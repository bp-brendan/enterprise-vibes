# Release version of this deployable architecture. Bumped with every Clubhouse vX.Y.Z tag; ci/validate_catalog.py
# checks it against CHANGELOG.md, and the release job against the tag.
#
# The studio and site image follows this version unless app_image_reference deliberately overrides it. IBM Cloud
# catalog updates ("package version change only") keep a workspace's stored hidden inputs, so a value equal
# to an OLDER official release tag (ghcr.io/bp-brendan/enterprise-vibes:vX.Y.Z) is treated as a
# stale catalog default and replaced by this release's image. To run an older official image on purpose,
# pin it by digest (…/enterprise-vibes@sha256:…); any other registry, tag or digest is used as given.
locals {
  release_version = "2.4.4"
  official_image  = "ghcr.io/bp-brendan/enterprise-vibes"

  image_override  = trimspace(var.app_image_reference)
  pinned_official = regexall("^${replace(local.official_image, ".", "\\.")}:v(\\d+)\\.(\\d+)\\.(\\d+)$", local.image_override)
  release_parts   = [for p in split(".", local.release_version) : tonumber(p)]
  release_rank    = local.release_parts[0] * 1000000 + local.release_parts[1] * 1000 + local.release_parts[2]
  pinned_rank     = length(local.pinned_official) == 0 ? -1 : tonumber(local.pinned_official[0][0]) * 1000000 + tonumber(local.pinned_official[0][1]) * 1000 + tonumber(local.pinned_official[0][2])
  stale_pin       = local.pinned_rank >= 0 && local.pinned_rank < local.release_rank

  effective_image = local.image_override == "" || local.stale_pin ? "${local.official_image}:v${local.release_version}" : local.image_override
}
