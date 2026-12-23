#!/bin/sh
# Usage: check-image-tags.sh [--allow-digest <digest>] <namespace/repo> <tag>...
#
# A published tag is immutable (docs/spec.md, section 15.9), so the release
# workflow has to know about it before it pushes. --allow-digest is for the
# rerun of a push that stopped halfway: the tag it did write already names the
# manifest to publish. Only a 404 counts as free, because an outage or a refused
# login says nothing about the tag.
set -eu
: "${DOCKERHUB_USERNAME:?the repository secret is missing}"
: "${DOCKERHUB_TOKEN:?the repository secret is missing}"
allowed=
if [ "$1" = --allow-digest ]; then
  allowed=${2:?no digest after --allow-digest}
  shift 2
fi
repo=$1
shift

# The credentials and the bearer go to curl on stdin, out of the process list.
answer=$(printf 'user = "%s:%s"\n' "$DOCKERHUB_USERNAME" "$DOCKERHUB_TOKEN" |
  curl -fsS -K - "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull")
# Read with sed: jq is not a prerequisite of the repo, and the unit tests run this.
bearer=$(printf '%s' "$answer" |
  sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
if [ -z "$bearer" ]; then
  echo "Docker Hub gave no token, nothing is pushed" >&2
  exit 1
fi

for tag; do
  answer=$(printf 'header = "Authorization: Bearer %s"\n' "$bearer" |
    curl -sS -K - -I -o /dev/null -w '%{http_code} %header{docker-content-digest}' \
      -H 'Accept: application/vnd.oci.image.index.v1+json' \
      -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' \
      -H 'Accept: application/vnd.oci.image.manifest.v1+json' \
      -H 'Accept: application/vnd.docker.distribution.manifest.v2+json' \
      "https://registry-1.docker.io/v2/$repo/manifests/$tag")
  status=${answer%% *}
  digest=${answer#* }
  case $status in
    404) echo "$tag" ;;
    200)
      if [ -n "$allowed" ] && [ "$digest" = "$allowed" ]; then continue; fi
      echo "$repo:$tag already exists on Docker Hub, nothing is pushed" >&2
      exit 1
      ;;
    *)
      echo "$repo:$tag: Docker Hub answered $status, nothing is pushed" >&2
      exit 1
      ;;
  esac
done
