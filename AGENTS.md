# Netba Console

## Pagination

Use cursor-based pagination for paginated lists and upstream API requests. Provide Previous and Next controls. Disable Previous on the first page and Next on the last page. Do not require page numbers, offsets, arbitrary page jumps, or a total count for navigation.

Start without a cursor. Use the cursors returned by the service. For forward-only APIs, keep a history of page-start cursors so users can go back. Clear that history and restart from the first page when the search, filters, sort order, or page size changes.

## Upstream API requests

When Netba Console needs a new or changed API from an upstream project, notify that project's work thread and ask it to implement the change. Describe the use case, expected inputs and outputs, authorization requirements, and acceptance criteria.

If you cannot identify or reach the upstream thread, tell the user which project and API are needed and provide the request for forwarding.

## Task completion

After every task that changes the repository, complete the following Git workflow.

1. Verify the changes and commit only the work for this task on a task branch.
2. Merge the task branch into `main` or the target branch specified by the user.
3. Push the updated target branch to `origin` and verify that the remote contains the merged commits.
4. Delete the merged task branch locally and on `origin` if it exists there. Remove any temporary worktree created for the task before deleting its branch.

Preserve unrelated changes and branches. If a step is blocked, report what remains and why.
