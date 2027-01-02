# Design Decisions: Reactor Queue Feed

## The page reads GitHub through a local host, not from the window

- **Decision**: A loopback HTTP host holds the GitHub token and the window only gets the list.
- **Date**: 2026-12-03
- **Why**: The token never reaches the UI. The page then has one data path, whatever shell shows it.
- **Rejected**: IPC from the Electron main process to the window. It would tie the page to Electron and give any other shell no data path.
- **Evidence**: Owner requirement that no token reaches the UI.

## The first paint comes from the saved queue; events carry the refresh

- **Decision**: The host answers from the last good queue, saved to the Catalyst folder, and refreshes behind it once it is older than 60 seconds. A change event tells the page to re-read.
- **Date**: 2026-12-03
- **Why**: A cold read takes tens of seconds, and the owner opens the app to act. The saved queue paints at once, and the event swaps in the fresh one without a poll loop. One 60 second clock decides when the queue is old.
- **Rejected**: Polling `/api/queue`. It repeats reads the host already caches.
- **Evidence**: Owner requirement to never wait on GitHub.

## The feed and the connection are separate features

- **Decision**: The feed serves and caches the queue. The GitHub connection signs in, reads, and respects rate limits.
- **Date**: 2026-12-06
- **Why**: The feed is the app host's job and the connection is the reader's job. Each has one reason to change.
- **Rejected**: One scenario of the app host for both. It was not something the owner does with the app.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.

## A manual refresh has a 10 second floor, held by the host

- **Decision**: The host reads for a manual refresh at most once every 10 seconds and answers sooner calls from the last queue.
- **Date**: 2026-12-05
- **Why**: Repeated clicks or a stuck client cannot burn the GitHub rate limit. The host owns the token and the limit, so it owns the cap.
- **Rejected**: A cap in the page only. Any other client of `POST /api/refresh` would skip it.
- **Evidence**: [PR 353](https://github.com/Xerilium/catalyst/pull/353) review.
