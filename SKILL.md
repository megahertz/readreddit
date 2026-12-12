---
name: readreddit
description:
  Read a public Reddit post and its nested comments when given a thread URL.
---

From this skill's directory, run `node skill.js "<reddit-post-url>"`. The
launcher installs missing dependencies. Read the JSON from stdout and follow
`comments` and `subcomments` for replies. Diagnostics go to stderr.

By default only the initially displayed comments are returned.
`unloadedCommentCount` shows how many are missing: on the post for the whole
thread, on a comment for its branch. If they matter for the task, add
`--comments-level 1` or higher to load further replies. Large threads then take
minutes, because the reader pauses between actions, so allow a long timeout.
