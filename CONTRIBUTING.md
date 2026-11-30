# Contributing

Thank you for helping. Issues and pull requests are welcome.

- **Before a pull request:** `npm ci`, then `npm run check` (lint and tests). Changes to the app should also pass
  `npm run test:web` (CI runs it on every pull request).
- **Keep the promises:** no external requests, no analytics, no uploads. Every library is copied into the site at build
  time, and image math lives only in `src/shared/engine.js`.
- **Sign off your commits** (Developer Certificate of Origin, https://developercertificate.org): add
  `Signed-off-by: Your Name <you@example.com>` with `git commit -s`. It certifies that you wrote the change, or
  have the right to submit it, under the project's MIT license.
- The name and logo are trademarks of Platform AEC Inc.; see TRADEMARKS.md.
