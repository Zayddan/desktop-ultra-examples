# Desktop Ultra examples

Example apps for [Desktop Ultra](https://github.com/Zayddan/desktop-ultra).
Useful as they are, and a good place to start your own.

| App | What it does | Shows how to |
|---|---|---|
| [Markdown](apps/markdown) | write Markdown with a live preview | open and save the files the user picks, add menus |
| [Cron Jobs](apps/cron) | see and edit your scheduled tasks | run a backend on the server, add a widget and menus |

## Install

In Desktop Ultra, open **Apps → Discover**. Or copy an app's folder to the
server, then **Apps → Install From… → A folder on this server**.

## Make your own

Copy an app's folder, change `id` and `name` in its `manifest.json`, and read
the [app guide](https://github.com/Zayddan/desktop-ultra/blob/main/docs/apps.md).

## Release a new version

Bump `version` in the app's `manifest.json`, then:

```sh
git tag cron-v1.1.0 && git push origin cron-v1.1.0
desktop-ultra app pack apps/cron
gh release create cron-v1.1.0 io.github.zayddan.cron-1.1.0.tar.gz
```

`app pack` prints a catalog entry made for a `v1.1.0` tag: replace it with
`cron-v1.1.0` in `source.tag`, `download` and `icon`. Then, in the
[catalog](https://github.com/Zayddan/desktop-ultra-apps), update the app's
`version`, `source.tag`, `download`, `icon` and `sha256` in a pull request.

## License

MIT
