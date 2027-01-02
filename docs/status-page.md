# Status page

[versatiles.org/orthophotos](https://versatiles.org/orthophotos/) shows the status of every region. The workflow "Status Check" builds and publishes it on every push to `main`, and every hour if the files on the storage box have changed. Nothing has to be committed for that.

1. It takes the last published listing, `region-stats.json` on the page itself.
2. `src/status-fetch.ts` lists the files on the storage box. It reads the tile counts only of new or changed files, by size and date. It also records the regions that workers have taken in the queue, which the page shows as "Building".
3. `src/status-build.ts` builds the page. Which status a region gets from the listing is in `src/status/current.ts`.

If the storage box can't be reached, the page keeps the last published listing, and the run shows a warning. After two days, the hourly run fails, so that GitHub sends a mail. GitHub also stops the hourly runs after 60 days without a commit in the repository.

The listing in the repository, `data/region-stats.json`, isn't needed for the page any more. `./workers.sh` uses its file sizes to forecast the disk space, so update it with `npm run status:fetch` and commit it after a release.

## Working on the page

`npm run status:dev` builds the page into `web/` and serves it at http://localhost:8081/ (another port with `PORT=…`). When a source file of the page changes, it builds the page again, and the browser reloads; a change to `web/index.css` or `web/index.js` only reloads it. It uses the listing in `data/region-stats.json`, so recent uploads only show after `npm run status:fetch`, which changes that committed file.

## Access to the storage box

The workflow uses a sub-account of the storage box that can only read the orthophoto folder. Without the three secrets below, for example in a fork, it builds the page with the listing in the repository.

1. Create a key without a passphrase: `ssh-keygen -t ed25519 -N '' -C orthophotos-status -f status-key`
2. In the Hetzner Console, create a sub-account of the storage box with the orthophoto folder as its base directory, and with SSH support and external reachability. It gets its own host name, `<sub-account>.your-storagebox.de`, which can take a few minutes to work.
3. Install the key, while the sub-account can still write: `ssh -p 23 <sub-account>@<sub-account>.your-storagebox.de install-ssh-key < status-key.pub`
4. Set the sub-account to read-only.
5. Check that the host key is the same as the main account's, then save the secrets of the repository:

```bash
gh secret set STORAGE_BOX_HOST --body '<sub-account>@<sub-account>.your-storagebox.de'
gh secret set STORAGE_BOX_KEY < status-key
ssh-keygen -F '[<sub-account>.your-storagebox.de]:23' | grep -v '^#' | gh secret set STORAGE_BOX_KNOWN_HOSTS
```

6. Delete the two key files and start the workflow: `gh workflow run status-check.yml`
