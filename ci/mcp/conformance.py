"""MCP conformance: drive a running Teamspace with the official Python `mcp` SDK client.

watsonx Orchestrate and most Python agents use this SDK, so CI runs it against a local Teamspace in DEMO_MODE
(no token needed there) with both the 1.x and 2.x SDK lines. Usage: python conformance.py http://127.0.0.1:8181/mcp
Exit code is non-zero on any failure.
"""

import asyncio
import os
import sys

from mcp import ClientSession

try:  # 2.x name
    from mcp.client.streamable_http import streamable_http_client as _connect
except ImportError:  # 1.x name
    from mcp.client.streamable_http import streamablehttp_client as _connect

# Read-only tools that need no arguments; at least one must succeed.
NO_ARG_TOOLS = ["list_projects_and_exports", "list_team_skills", "get_urgent_status", "list_team_catalog"]
EXPECTED_TOOLS = {"list_projects_and_exports", "get_project_outputs", "list_team_skills", "get_team_skill"}


def a(obj, camel):
    """Field access across SDK lines: 1.x uses camelCase (serverInfo), 2.x snake_case (server_info)."""
    if hasattr(type(obj), "model_fields") and camel in type(obj).model_fields:
        return getattr(obj, camel)
    snake = "".join("_" + c.lower() if c.isupper() else c for c in camel)
    return getattr(obj, snake)


def check(cond, msg):
    if not cond:
        print(f"FAIL: {msg}")
        sys.exit(1)
    print(f"ok   {msg}")


async def main(url):
    step = float(os.environ.get("MCP_STEP_TIMEOUT", "10"))
    async with _connect(url) as streams:
        read, write = streams[0], streams[1]
        async with ClientSession(read, write) as session:
            init = await asyncio.wait_for(session.initialize(), step)
            check(a(init, "serverInfo").name == "Teamspace", f"initialize -> {a(init, "serverInfo").name} ({a(init, "protocolVersion")})")
            check(init.capabilities.tools is not None, "server advertises tools")

            tools = await asyncio.wait_for(session.list_tools(), step)
            names = {t.name for t in tools.tools}
            check(EXPECTED_TOOLS <= names, f"list_tools -> {len(names)} tools incl. {sorted(EXPECTED_TOOLS)}")
            for t in tools.tools:
                check(bool(t.description) and a(t, "inputSchema").get("type") == "object", f"tool {t.name} has description and object schema")

            if init.capabilities.prompts is not None:
                prompts = await asyncio.wait_for(session.list_prompts(), step)
                check(isinstance(prompts.prompts, list), f"list_prompts -> {len(prompts.prompts)} prompts")
                if prompts.prompts:
                    p = prompts.prompts[0]
                    args = {a.name: "test" for a in (p.arguments or []) if a.required}
                    got = await asyncio.wait_for(session.get_prompt(p.name, args), step)
                    check(len(got.messages) > 0, f"get_prompt {p.name} -> {len(got.messages)} messages")

            if init.capabilities.resources is not None:
                res = await asyncio.wait_for(session.list_resources(), step)
                check(len(res.resources) > 0, f"list_resources -> {len(res.resources)} resources")
                first = await asyncio.wait_for(session.read_resource(res.resources[0].uri), step)
                check(len(first.contents) > 0, f"read_resource {res.resources[0].uri}")

            called = 0
            for name in NO_ARG_TOOLS:
                if name not in names:
                    continue
                result = await asyncio.wait_for(session.call_tool(name, {}), step)
                check(not a(result, "isError") and len(result.content) > 0, f"call_tool {name}")
                called += 1
            check(called > 0, "at least one tool call succeeded")

            # The spec allows either a JSON-RPC error or a result with isError for an unknown tool.
            try:
                bad = await asyncio.wait_for(session.call_tool("no_such_tool", {}), step)
                check(a(bad, "isError"), "unknown tool returns isError")
            except asyncio.TimeoutError:
                check(False, "unknown tool answered promptly")
            except Exception as exc:  # McpError (1.x) / MCPError (2.x)
                check("rror" in type(exc).__name__, f"unknown tool returns a JSON-RPC error ({type(exc).__name__})")
    print("MCP conformance passed")


if __name__ == "__main__":
    try:
        asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8181/mcp"))
    except Exception as exc:  # protocol errors, timeouts
        print(f"FAIL: {type(exc).__name__}: {exc}")
        sys.exit(1)
