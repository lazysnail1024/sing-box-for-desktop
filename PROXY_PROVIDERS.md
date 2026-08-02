# Proxy Providers

This fork implements proxy providers in the Electron main process. The sing-box core still
receives an ordinary, fully materialized sing-box configuration; no core option types are
modified.

## Source configuration

Add `x_proxy_providers` at the configuration root and `x_provider` to a `selector` or
`urltest` outbound:

```json5
{
  x_proxy_providers: {
    airport: {
      type: "http",
      url: "https://example.com/subscription",
      format: "auto",
      interval: "6h",
      strict: true,
      header: {
        "User-Agent": ["sing-box/1.14.0"],
      },
      filter: "(?i)香港|HK|Hong Kong",
      exclude_filter: "(?i)流量|到期|套餐",
      exclude_type: "http|socks5",
      override: {
        additional_prefix: "机场A | ",
        skip_cert_verify: false,
        tcp_fast_open: true,
      },
    },
  },
  outbounds: [
    { type: "direct", tag: "direct" },
    {
      type: "selector",
      tag: "香港手选",
      outbounds: ["direct"],
      x_provider: {
        use: ["airport"],
        filter: "(?i)香港|HK",
        exclude_filter: "(?i)测试",
        on_empty: "error",
      },
    },
  ],
}
```

The profile file remains the source configuration above. Before checking or starting it, the
Desktop application downloads providers, imports their proxy outbounds, expands policy groups,
removes all `x_` fields, and asks the bundled sing-box core to validate the result.

## Provider input order

With `format: "auto"`, the response is interpreted in this order:

1. Complete sing-box JSON/JSON5 containing `outbounds`.
2. A JSON/JSON5 array of sing-box outbound objects.
3. Strict Base64 or Base64URL; decoded sing-box JSON is tried first.
4. A decoded or unencoded URI list.

Native sing-box outbound objects are passed through without protocol-specific conversion. Their
tags are namespaced as `<provider> / <node name>`. A referenced `detour` proxy is imported as a
hidden dependency even when filters exclude it from policy-group choices.

URI conversion currently supports only VLESS with raw TCP, TLS or REALITY, Vision flow, uTLS,
ALPN, and `packetEncoding`. WebSocket, gRPC, QUIC and other URI protocols are rejected rather than
silently mistranslated.

## Filtering and overrides

Provider and group `filter` expressions are OR conditions. `exclude_filter` and `exclude_type`
run first. A string may contain multiple expressions separated by backticks. A leading `(?i)` is
translated to JavaScript's case-insensitive flag for that expression.

Supported override fields are:

- `additional_prefix`, `additional_suffix`
- `proxy_name`: ordered `{ pattern, target }` replacements
- `skip_cert_verify`
- `dialer_proxy`, `interface_name`, `routing_mark`
- `tcp_fast_open`, `tcp_multi_path`
- `udp: false`

Unknown override fields are errors.

## Cache and refresh behavior

Provider responses are stored under the private Desktop user-data directory using a SHA-256 cache
key; URLs, authorization headers and tokens are not used as path names. ETag and Last-Modified are
supported. New content is committed only after provider parsing, full materialization, and the
official core check succeed. If an update fails, the running service and the last successful cache
remain in use.

When `interval` is set, the selected running profile refreshes at the earliest provider deadline.
An unchanged semantic hash does not restart the service. Failures use exponential retry delay while
the current service continues running.

## Current limits

- HTTP/HTTPS providers only; no file or inline provider.
- No Clash YAML `proxies` conversion.
- URI conversion is VLESS-only in this version.
- No provider-specific health-check runtime or provider REST API.
- Provider downloads do not route through a sing-box outbound.
- Source configuration export does not export the generated runtime configuration.
