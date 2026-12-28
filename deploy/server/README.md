# Server

The central service: people sign in, design slides and publish them to their own screens. There are two ways to run it:

- **With d.rymcg.tech:** follow [its guide](d.ry/billboard/README.md).
- **With Docker Compose and your own HTTPS proxy:** use `compose.yaml` in this folder. Follow [the central server guide](../../docs/CENTRAL.md#install).

Use one or the other. They keep their data in different volumes, `billboard_data` and `billboard-central_data`. Both build the same `Dockerfile`, from the root of the repository.
