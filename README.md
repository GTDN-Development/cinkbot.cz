# Cinkbot

Open source invoicing for Czech freelancers and small businesses. Send CZK invoices with QR payment codes, track payments and export PDF, ISDOC and CSV files for your accountant.

[Use for free](https://cinkbot.cz/) · [Self-host](#self-host-with-docker-compose) · [Help in Czech](https://cinkbot.cz/docs) · [Development](docs/development.md)

<picture>
  <source media="(max-width: 600px)" srcset="apps/web/src/assets/prehled-mobile.webp">
  <img alt="Cinkbot dashboard showing outstanding invoices and payments with sample data" src="apps/web/src/assets/prehled-desktop.webp">
</picture>

## Self-host with Docker Compose

With Docker Compose, Buildx, OpenSSL and a POSIX shell, run these commands from the repository root.

```sh
./deploy/cinkbot init
./deploy/cinkbot build
./deploy/cinkbot up
```

[Register locally](http://127.0.0.1:5180/registrace) and get the verification code from [Mailpit](http://127.0.0.1:5181). By default, all mail stays local. Before going public, [configure access, HTTPS, SMTP and backups](docs/self-hosting.md).

## MCP and REST API

[Connect an AI agent](https://cinkbot.cz/docs/pripojeni) to `https://app.cinkbot.cz/mcp` using Streamable HTTP, OAuth and dynamic client registration. Start with read-only access to one profile. [Self-hosted MCP setup](docs/self-hosting.md#remote-mcp).

For the hosted REST API, you need a [separate OAuth client](docs/architecture.md#connecting-mcp-clients). [View the OpenAPI specification](https://app.cinkbot.cz/api/v1/openapi.json).

---

Built by [GTDN](https://www.gtdn.online/). Code and docs use the [MIT License](LICENSE). See [brand rules](BRAND.md) for the name and artwork.
