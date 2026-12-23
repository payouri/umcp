#!/bin/sh
# Fails unless every tag is free on Docker Hub. The published tags are
# immutable (docs/spec.md, section 15.9), so the release workflow asks before
# it pushes anything.
#
#   sh tools/check-image-tags.sh <namespace/repo> <tag>...
#
# Reads DOCKERHUB_USERNAME and DOCKERHUB_TOKEN. Only a 404 counts as free: any
# other answer stops the publication.
set -eu
: "${DOCKERHUB_USERNAME:?the repository secret is missing}"
: "${DOCKERHUB_TOKEN:?the repository secret is missing}"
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
  status=$(printf 'header = "Authorization: Bearer %s"\n' "$bearer" |
    curl -sS -K - -I -o /dev/null -w '%{http_code}' \
      -H 'Accept: application/vnd.oci.image.index.v1+json' \
      -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' \
      -H 'Accept: application/vnd.oci.image.manifest.v1+json' \
      -H 'Accept: application/vnd.docker.distribution.manifest.v2+json' \
      "https://registry-1.docker.io/v2/$repo/manifests/$tag")
  case $status in
    404) ;;
    200)
      echo "$repo:$tag already exists on Docker Hub, nothing is pushed" >&2
      exit 1
      ;;
    *)
      echo "$repo:$tag: Docker Hub answered $status, nothing is pushed" >&2
      exit 1
      ;;
  esac
done
