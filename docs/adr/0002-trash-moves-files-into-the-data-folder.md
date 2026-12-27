# Trash moves files into the data folder

Deleting in the app is a soft delete: the Item or Part is moved to `<library>/.stl-wrangler/trash/`, and its original path is recorded, so that Restore can put it back. Clean-up deletes it for good. Marking a file deleted while leaving it in place was rejected: the filesystem is the source of truth, so a "deleted" file would still show up in Finder and slicers, and moving it outside the app would bring it back.
