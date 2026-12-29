# Model marks live in the database, not in marker files

A folder becomes a Model only when the user marks it. Inferring Models from folder layout was rejected: a `misc/` folder of unrelated STLs would become one Model, and a Model split into `supported/` and `unsupported/` would become two. The mark is stored in SQLite, keyed by folder path, not as a marker file inside the folder. This keeps the rule that the app writes nothing outside `.stl-wrangler/` except the user's own file operations.

## Consequences

When a Model folder is moved outside the app, nothing on disk says it was a Model. The Model is re-linked indirectly. Its Parts re-link by content hash as usual, and each re-linked Part implies a new folder: its new path minus its position inside the Model. Once the watcher is idle, if every present Part sits under that folder, the Model moves there. If the Parts are scattered, they become Standalone STLs and the Model stays Missing.

Model Sets are marked the same way, as rows in the same table with their own kind. STLs don't record which Set they were in, so a Set can't check that all of them moved together. It follows the first STL that re-links in the same position inside the Set's folder. If an STL from a deleted Set was moved into an unrelated folder while the app was closed, that folder can be mistaken for the Set; unmarking it fixes that.
