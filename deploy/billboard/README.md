# Deploying the central server with d.rymcg.tech

Runs the [central service](../../docs/CENTRAL.md) behind the Traefik of [d.rymcg.tech](https://github.com/EnigmaCurry/d.rymcg.tech), which handles HTTPS. The image is built from this checkout, including changes that aren't committed.

You need a server that d.rymcg.tech already manages, with Traefik installed, its Docker context selected, and a DNS record and certificate for the hostname.

## Deploy

Run every command from this folder, `deploy/billboard`. The Makefile expects d.rymcg.tech in `~/git/vendor/enigmacurry/d.rymcg.tech`; if yours is somewhere else, add `ROOT_DIR=/path/to/d.rymcg.tech`.

```bash
make config
make install
make add-account name=NAME    # asks for a password of at least 10 characters
make open
```

To update, pull the new code and run `make install` again. Accounts and slides are kept.

## Other commands

```bash
make accounts                 # list everyone
make password name=NAME       # also signs them out everywhere
make logs
```

- Settings are in `.env_<context>_<instance>` in this folder, which Git ignores. `.env-dist` explains them. Run `install` after a change.
- `uninstall`, `reinstall` and `destroy` are refused until you set `BILLBOARD_INSTANCE_PROTECTION=false`. `destroy` deletes all accounts and slides.
- Traefik must accept large uploads: up to 1 GB, within `TRAEFIK_WEBSECURE_READ_TIMEOUT` (10 minutes by default).
- To back up, follow [the central server guide](../../docs/CENTRAL.md#back-up-and-restore), but use `make stop` and `make start`, and the volume `billboard_data`.
