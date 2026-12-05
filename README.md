# al-control

The control room CLI for [Assembly Line](https://assemblyline.sh): watch and operate factories
on this machine or on machines you reach over SSH. See what's in every bin, why workpieces
failed, and start or stop factory sessions.

## Install

```bash
npm install -g @assemblyline/al-control
```

Node.js 18+, macOS or Linux. A remote host needs only `node`, `pm2` and key-based SSH; nothing
is installed on it.

## Example

```bash
al-control lines status -f .                    # the factory you're in
al-control hosts use build-box                  # a host from ~/.al/al-control/config.yml
al-control lines status -f factory-acme
al-control workpieces watch inv-35 -f factory-acme
al-control workpieces errors                    # why things failed, on every factory
al-control procs restart -f factory-acme
```

al-control doesn't run stations or change definitions: [al-orc](https://github.com/assemblyline-sh/al-orc)
talks to the Orchestrator, and `npx factory stations run <CODE>`, from
[lib-factory](https://github.com/assemblyline-sh/lib-factory), runs one station locally.

## Docs

- [al-control reference](https://assemblyline.sh/docs/reference/al-control): every command,
  option and the config file
- [assemblyline.sh/docs](https://assemblyline.sh/docs): the method, the quickstart and the guides
- For agents: [assemblyline.sh/llms.txt](https://assemblyline.sh/llms.txt)
- How it works inside: [`docs/architecture/`](docs/architecture/)

## License

Apache-2.0
