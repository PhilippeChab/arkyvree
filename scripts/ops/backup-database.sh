#!/usr/bin/env bash
# Backs up the production database to a private bucket and keeps the newest KEEP copies of each kind: .github/workflows/
# backup.yml runs it every week, and on demand (docs/deployment.md, "Backups"). A copy is pg_dump's custom format, which
# pg_restore loads back. An older copy is removed only once the new one is in the bucket at its full size, so a run that
# fails never leaves fewer.
set -euo pipefail
# A command substitution stops on an error too, as the rest of the script does
shopt -s inherit_errexit

# Which copies this run makes and prunes: `weekly` (the schedule's) or `manual` (one asked for), each kept apart, so
# copies asked for before a risky change never push the weekly ones out
KIND="${BACKUP_KIND:-weekly}"
# How many copies of its kind the bucket keeps
KEEP="${KEEP:-4}"
# pg_dump refuses a server newer than itself: production runs PostgreSQL 18
PG_IMAGE="postgres:18-alpine"
# Where this kind's copies go in the bucket, each named for when it was made, so their names sort oldest first
PREFIX="backups/$KIND/"

# Newer AWS CLIs add checksums to every request, which not every S3-compatible store accepts: only where one is required
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

die() {
  echo "backup: $*" >&2
  exit 1
}

# Dumps DATABASE_URL to $1, then reads the whole dump back, its data too, so a copy that can't be restored is never
# uploaded. The repository is public, and so are its runs' logs: an error names neither the database's host nor its user
dump_database() {
  local dir
  dir="$(dirname "$1")"
  docker run --rm -e DATABASE_URL --user "$(id -u):$(id -g)" -v "$dir:/out" "$PG_IMAGE" sh -c '
    set -o pipefail
    { pg_dump --format=custom --no-owner --no-privileges --file=/out/arkyvree.dump "$DATABASE_URL" &&
      pg_restore --file=/dev/null /out/arkyvree.dump; } 2>&1 |
      sed -E "s/(server at|host) \"[^\"]*\"/\1 \"<host>\"/g; s/(user|role|database) \"[^\"]*\"/\1 \"<\1>\"/g" >&2'
}

# The bucket's copies of this kind, oldest first, one per line
list_copies() {
  local keys
  keys="$(aws s3api list-objects-v2 --bucket "$BACKUP_BUCKET" --prefix "$PREFIX" --query 'Contents[].Key' --output text)"
  tr '\t' '\n' <<<"$keys" | grep -E "^${PREFIX}arkyvree-.+\.dump$" | sort || true
}

# Removes every copy of this kind but the newest KEEP. A listing that fails stops the run, which fails: nothing removed
prune_copies() {
  local listing copies=()
  listing="$(list_copies)"
  [[ -z "$listing" ]] || mapfile -t copies <<<"$listing"
  local extra=$((${#copies[@]} - KEEP))
  for ((i = 0; i < extra; i++)); do
    aws s3 rm --only-show-errors "s3://$BACKUP_BUCKET/${copies[i]}"
    echo "backup: removed ${copies[i]}"
  done
}

# Uploads $1 as $2, and checks the bucket holds all of it
upload_copy() {
  local size stored
  size="$(stat -c %s "$1")"
  aws s3 cp --no-progress --only-show-errors "$1" "s3://$BACKUP_BUCKET/$2"
  stored="$(aws s3api head-object --bucket "$BACKUP_BUCKET" --key "$2" --query ContentLength --output text)"
  [[ "$stored" == "$size" ]] || die "the bucket holds $stored bytes of $2, not its $size"
  echo "backup: uploaded $2 ($size bytes)"
}

main() {
  : "${DATABASE_URL:?the database to back up: its direct connection, without -pooler}"
  : "${BACKUP_BUCKET:?the bucket the copies go to}"
  : "${AWS_ENDPOINT_URL:?the S3 endpoint of the bucket}"
  [[ "$KIND" =~ ^(weekly|manual)$ ]] || die "BACKUP_KIND must be weekly or manual"
  [[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "KEEP must be a whole number of copies, at least 1"

  # The dump's folder, which the exit removes however the run ends (main's locals are gone by then)
  DUMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$DUMP_DIR"' EXIT
  dump_database "$DUMP_DIR/arkyvree.dump"
  upload_copy "$DUMP_DIR/arkyvree.dump" "${PREFIX}arkyvree-$(date -u +%Y-%m-%dT%H-%M-%SZ).dump"
  prune_copies
}

main "$@"
