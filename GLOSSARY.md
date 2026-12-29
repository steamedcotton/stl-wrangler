# STL Wrangler

A locally running app for browsing and organizing a directory of downloaded 3D-printable files.

## Language

**Library**:
The directory on disk that the app is pointed at, and everything under it.
_Avoid_: Collection, repository, vault

**STL**:
A single `.stl` file in the Library. The only file type the app treats as printable.
_Avoid_: Mesh, object, asset

**Model**:
A folder in the Library whose STLs together make up one printable thing, organized as a single unit.
_Avoid_: Project, kit, thing, design

**Model Set**:
A folder in the Library that groups many Models and Standalone STLs released together, such as an artist's monthly release, however its folders are arranged. A Model Set never sits inside a Model or another Model Set. What's in a Model Set is decided by where it sits on disk; the Models and STLs inside keep their own tags and photos.
_Avoid_: Bundle, collection, pack, release

**Standalone STL**:
An STL that is not part of any Model and is organized on its own.
_Avoid_: Loose file, orphan

**Part**:
An STL anywhere inside a Model's folder, including its subfolders. Models never contain other Models or Model Sets.
_Avoid_: Component, piece, sub-file

**Item**:
A Model Set, a Model or a Standalone STL: the unit that shows up in the grid and that carries tags and print photos. A Model Set's tags are its own: they don't pass to what's inside it.
_Avoid_: Entry, thing, record

## Lifecycle

**Trash**:
Where a deleted Item goes when it's deleted in the app. It stays recoverable there, and Restore puts it back at its original path.
_Avoid_: Recycle bin, archive

**Missing**:
The state of an STL that disappeared from disk outside the app. It is remembered so that it can be re-linked if the same contents reappear elsewhere.
_Avoid_: Deleted, orphaned

**Re-link**:
Reattaching a Missing STL's tags and photos to a file with identical contents that appeared at a new path.
_Avoid_: Reconnect, match

**Clean-up**:
The user-confirmed action that permanently deletes everything in the Trash and forgets STLs that have been Missing for a long time.
_Avoid_: Purge, empty, garbage collection

**Duplicate**:
Two or more STLs in the Library with identical contents, at different paths. Each copy is still its own STL.
_Avoid_: Copy, clone

## Organizing

**Tag**:
A flat, lowercase label on an Item, written with a leading `#` (e.g. `#miniature`). A tag exists only while at least one Item uses it.
_Avoid_: Label, category, keyword

**Print Photo**:
A picture the user took of a real-world print, attached to an Item.
_Avoid_: Image, picture, gallery

**Cover**:
The image shown on an Item's or a folder's card: a folder image, a Thumbnail, a Print Photo, or for a Model Set the Cover of one of its Models.
_Avoid_: Hero image, preview

**Thumbnail**:
A picture rendered from an STL's 3D geometry, shared by all Duplicates of that STL.
_Avoid_: Preview, render
