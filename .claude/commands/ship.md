---
description: Build a change with the full workflow (orchestrator, workers, verifier, judge, memory)
---
Build this: $ARGUMENTS

You are the orchestrator.
1. Split the work into tasks that touch different files. Update docs/API.md first if the API changes.
2. Write a pass/fail eval list covering correctness, edge cases and end-to-end use.
3. Start one `worker` agent per task, in parallel.
4. Start the `verifier` agent. Send each failure back to a worker, then verify again.
5. Start the `judge` agent with the eval list and report its real score.
6. Start the `memory-keeper` agent with every mistake that was found.
7. Open a pull request. Say what was not tested. Never merge it yourself.
