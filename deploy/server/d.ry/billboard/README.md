# Deploying the central server with d.rymcg.tech

Runs the [central service](../../../../docs/CENTRAL.md) behind the Traefik of [d.rymcg.tech](https://github.com/EnigmaCurry/d.rymcg.tech), which handles HTTPS. The image is built from this checkout, including changes that aren't committed.

You need a server that d.rymcg.tech already manages, with Traefik installed, its Docker context selected, and a DNS record and certificate for the hostname.

## Deploy

Run every command from this folder, `deploy/server/d.ry/billboard`. Keep the name `billboard`: d.rymcg.tech names the project and its data volume after it. The Makefile expects d.rymcg.tech in `~/git/vendor/enigmacurry/d.rymcg.tech`; if yours is somewhere else, add `ROOT_DIR=/path/to/d.rymcg.tech`.

```bash
make config     # asks for the domain name and the first account
make install    # also creates that account, if there are none yet
make open       # sign in
```

You also need Node on this computer.

To update, pull the new code and run `make install` again. Accounts and slides are kept.

## The first account

`make config` suggests the username `admin` and generates a password, or lets you type one. The name has no special meaning: it is an ordinary account with its own slides and screens.

- **To see a generated password,** open `.env_<context>_<instance>` in this folder (or in `DRT_ENV_DIR`, if you use that) and look for `BILLBOARD_INITIAL_PASSWORD`. It is never shown on screen.
- **It is stored as plain text there,** even if you don't export it. Only you can read the file. `make config` can also add it to d.rymcg.tech's `passwords.json`.
- **It is used once.** If there are any accounts, `make install` changes nothing, even if the username or password in the file is different. A password generated for an existing server doesn't work there.
- **To change a password later,** use `make password name=NAME`. The saved copies then still hold the old one, so correct or clear them.
- **After `make destroy`,** or for a copy of this instance, the next `make install` uses the saved settings again.
- **To add accounts yourself instead,** leave the username blank.

If creating the account fails, the service stays installed. Fix what the message says and run `make install` again.

## Update a server from before these settings

Nothing is required: `make install` works without them. The next `make config` offers to add the two settings; answer yes. Then clear the username it suggests, as your accounts already exist.

## Other commands

```bash
make add-account name=NAME    # asks for a password of at least 10 characters
make accounts                 # list everyone
make password name=NAME       # also signs them out everywhere
make logs
```

- Settings are in `.env_<context>_<instance>` in this folder, which Git ignores. `.env-dist` explains them. Run `install` after a change.
- If you use `DRT_ENV_DIR`, settings and `passwords.json` go there. Running `make config` a second time then stops with "Missing env-dist file", as d.rymcg.tech only looks for templates in its own checkout. Edit the settings file with `make config-edit` instead.
- `uninstall`, `reinstall` and `destroy` are refused until you set `BILLBOARD_INSTANCE_PROTECTION=false`. `destroy` deletes all accounts and slides.
- Traefik must accept large uploads: up to 1 GB, within `TRAEFIK_WEBSECURE_READ_TIMEOUT` (10 minutes by default).
- To back up, follow [the central server guide](../../../../docs/CENTRAL.md#back-up-and-restore), but use `make stop` and `make start`, and the volume `billboard_data`.

## If you deployed from `deploy/billboard` before

This folder used to be there. Git moves its own files, but not your settings. After pulling, and before the next `make install`, move them from the root of the repository:

```bash
mv -n deploy/billboard/.env_* deploy/server/d.ry/billboard/
```

If you have a `passwords.json` there, move it too. Then `deploy/billboard` can be deleted; `make install` writes the `docker-compose.override_*` files again. The project keeps its name, so accounts and slides stay.
