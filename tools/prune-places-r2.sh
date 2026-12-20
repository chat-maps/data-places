#!/usr/bin/env bash
# Deletes old place index files from the chat-maps R2 bucket, after a new
# one is published: every site/places/places-<hash>.bin and cells-<hash>.bin
# (its cell file) but the ones the pointer names and those uploaded in the
# last 7 days (pages and command
# lines may still hold a pointer to one of them for a while). With the aws
# CLI and the bucket's S3 keys (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
# R2_ENDPOINT, BUCKET in the environment; the Place index workflow has them):
#
#   tools/prune-places-r2.sh POINTER    # the pointer just published (places.json)
#
# KEEP_DAYS changes the 7.
set -euo pipefail
pointer=$1
site="s3://$BUCKET/site/places"
current=$(jq -r .url "$pointer")
current=${current##*/}
[[ $current == places-*.bin ]] || { echo "prune: the pointer names $current, not a places-<hash>.bin; nothing removed" >&2; exit 1; }
cells=$(jq -r '.cells // ""' "$pointer")
cells=${cells##*/}
cutoff=$(date -u -d "${KEEP_DAYS:-7} days ago" +%s)

aws s3 ls "$site/" --endpoint-url "$R2_ENDPOINT" | while read -r day time size name; do
  [[ $name == places-*.bin || $name == cells-*.bin ]] || continue
  [[ $name == "$current" || $name == "$cells" ]] && continue
  at=$(date -u -d "$day $time" +%s) || continue
  (( at < cutoff )) || continue
  aws s3 rm "$site/$name" --endpoint-url "$R2_ENDPOINT" --only-show-errors
  echo "removed $name (uploaded $day)"
done
echo "kept $current${cells:+ and $cells} and any from the last ${KEEP_DAYS:-7} days"
