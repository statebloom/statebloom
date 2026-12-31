#!/usr/bin/env bash
# Runs a command and ends it, with every process it started, when it takes longer than <seconds>.
#
# Usage: run-limited.sh <seconds> <command> [<argument>...]
#
# The exit status is the command's, or 137 after the limit. `timeout --kill-after` is not enough here: it
# is done as soon as the command itself has ended, so an apt-get below it that outlives SIGTERM keeps
# downloading, and keeps apt's locks. Only for a command that may be killed at any time, as a download may.
set -um # Job control gives each background command a process group of its own.

limit=$1
shift

"$@" < /dev/null &
group=$!
(
  sleep "$limit"
  kill -KILL -- "-$group"
) &
watchdog=$!

wait "$group"
status=$?
kill -KILL -- "-$watchdog" 2> /dev/null
# What the command left behind, if it ended by itself. The next command needs the locks these hold.
kill -KILL -- "-$group" 2> /dev/null
for _ in {1..100}; do
  kill -0 -- "-$group" 2> /dev/null || break
  sleep 0.1
done
exit "$status"
