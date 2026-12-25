# Runbook: private files that no record uses

**Use it when:** you want to check whether the private storage holds files of contact tickets or quotations that belong to nothing in the shop any more (issue 1954).

The script **only lists**. It changes and deletes nothing.

Set `P`, `V` and `dc()` as in [README.md](README.md).

## 1. List

Run it only where the database and the bucket belong to the same shop, so on that shop's own server. With a copied database or another shop's bucket, files that are in use show up in the list.

```sh
dc run --rm --no-deps medusa-server medusa exec ./src/scripts/unused-private-files.js
```

One line per file: when it was stored, its size and its key. The last line says how many of the checked files no record uses.

Left out: files of the last 24 hours (their ticket or quotation may still be being saved) and files that already wait to be deleted (Settings → System status; the shop deletes those itself).

**Keep the list on the server.** Do not paste it into an issue, a pull request, a chat or an email, and do not save it in the repository.

## 2. Check

1. 0 files: nothing to do.
2. Otherwise the owner looks at the list with the developer. A file can be here because its record was erased, or because a database backup from before the file was restored. In the second case the file may still be needed: do not delete it.
3. Only after the owner's yes, the developer deletes those files by hand in the Cloudflare dashboard (R2 → the private bucket). Write down how many and when, not the keys.
