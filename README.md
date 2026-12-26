# Desktop Ultra examples

Example apps for [Desktop Ultra](https://github.com/Zayddan/desktop-ultra).
Useful as they are, and a good place to start your own.

| App | What it does | Shows how to |
|---|---|---|
| [Markdown](apps/markdown) | write Markdown with a live preview | open and save the files the user picks, add menus |
| [Cron Jobs](apps/cron) | see and edit your crontab (Desktop Ultra now has **Scheduled Tasks** built in) | run a backend on the server, add a widget and menus |

## Install

Markdown is in **Apps → Discover**. For any of them, copy an app's folder to the
server, then open **Apps → Install From… → A folder on this server**.

## Make your own

Copy an app's folder, change `id` and `name` in its `manifest.json`, and read
the [app guide](https://github.com/Zayddan/desktop-ultra/blob/main/docs/apps.md).

## Release a new version

Bump `version` in the app's `manifest.json`, then:

```sh
git tag markdown-v1.3.0 && git push origin markdown-v1.3.0
desktop-ultra app pack apps/markdown
gh release create markdown-v1.3.0 io.github.zayddan.markdown-1.3.0.tar.gz
```

`app pack` prints a catalog entry made for a `v1.3.0` tag: replace it with
`markdown-v1.3.0` in `source.tag`, `download` and `icon`. Then, in the
[catalog](https://github.com/Zayddan/desktop-ultra-apps), update the app's
`version`, `source.tag`, `download`, `icon` and `sha256` in a pull request.

## License

MIT
