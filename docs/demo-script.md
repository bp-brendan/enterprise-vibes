# Workplane demo script (3 minutes)

For demos and trials. It uses the **Demo (sample content, 24-hour self-destruct)** variation (`demo` flavor), which costs $0 on free plans.

## Before the session (10 minutes, once)

1. In the IBM Cloud catalog, open **Workplane**, pick **Demo (sample content, 24-hour self-destruct)** and deploy. Nothing needs filling in. In a used or borrowed account it reuses the Lite Object Storage and watsonx.ai instances and puts everything in its own `<prefix>-workplane-<id>` resource group, so it's easy to find and remove.
2. Optional, for the Orchestrate moment: paste a watsonx Orchestrate instance CRN (a free trial works) into `orchestrate_instance_crn`. The Demo flavor then registers Workplane in that instance as the MCP server `workplane` during the deploy (`auto_register_orchestrate`, on by default here), with its own read-only key. Check the `orchestrate_registration_status` output; if it didn't work, use the [guided steps](team-console.md#watsonx-orchestrate) (two minutes).
3. Open the one-time launch link from the deployment outputs (open `launch_link_page` and choose **Show**) and create a passkey on the laptop you'll present from. You're the Admin. It works once, for 7 days; change `rotate_bootstrap_token` and deploy for a new one.
4. **One minute before you present**, open Workplane once. It scales to zero to stay free, so the first visit after a quiet spell takes 10 to 30 seconds. (`console_keep_warm` removes that wait but costs roughly US$20 to 25 a month, so leave it off unless you need it.)

## The 3 minutes

| Time | Show | Say |
| --- | --- | --- |
| 0:00 | **Home** in demo mode: app tiles, sample projects with outputs and diagrams, team notes, the broadcast banner, status pulse | "This is the team's home page for IBM Cloud work. It runs in the customer's own account, on free plans, and links into cloud.ibm.com rather than replacing it. The marked items are sample content." |
| 0:30 | **Start a project** → **One click deploy** → **$0 Serverless AI starter**. Point at the tags: One click deploy, Quickstart, $0, Self-destruct timer. Leave the timer at **24 hours** and press **Start project** | "Admins choose approved templates. This one needs no inputs. Every sandbox gets a timer: 24 hours by default, 72 at most, and Never is off, so demo accounts clean themselves up." |
| 1:15 | The new project tile with its live countdown, then **Status Pulse** | "The countdown lives in IBM Cloud tags on the project, so there's no extra database. Two hours before it ends the owner gets an Extend button; then an hourly job undeploys it through IBM Cloud Projects." |
| 1:45 | **Ask**: run **Catch me up** | "The assistant knows the team's projects, notes and skills, and uses watsonx.ai Lite inside a fair monthly allowance." |
| 2:15 | **Work with AI** → **Connect** → IBM Bob, Claude or **watsonx Orchestrate** → **Test connection** | "Every coding agent, and Orchestrate, gets the same view through one read-only MCP server. Admins switch it on, off or narrow what it shares, and every agent call shows up in Activity." |
| 2:45 | **Regulated squad microservice** tile in the team catalog | "For regulated teams: private endpoint, guarded bucket, least-privilege identity, tagged by layer for audit. Same one click, same $0." |

## After the session

- Turn **Demo mode** off (Customize → Content & layout) to show the customer an empty, real Workplane, or leave the deployment to the customer.
- To remove everything: undeploy the Workplane configuration in IBM Cloud Projects. Projects started from templates undeploy on their own when their timer ends; the projects themselves are kept, tagged torn down.

## If something goes wrong

- **The page takes a while or shows 502/503:** it's waking from zero. Wait 30 seconds and reload.
- **Orchestrate says "error fetching credentials" when importing or calling Workplane:** the `workplane` connection has no Live credentials. In Orchestrate open **Manage → Connections → workplane**, set **Live** to **Team credentials**, Bearer token, and paste the key (Regenerate prompt in Workplane gives a new one).
- **No templates in the team catalog:** the starter template release (`starter-v1.0.0`) must exist; see [starter-templates/README.md](../starter-templates/README.md). You can still show the flow in demo mode with the sample projects.
- **The resource group note says "default resource group":** the account is Lite (one resource group allowed). Everything works; it just shares the default group.
