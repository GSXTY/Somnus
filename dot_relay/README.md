# Somnus Dot relay

Experimental, independent relay service. Setup, privacy boundaries and isolated test commands are documented once in [docs/DOT_RELAY.md](../docs/DOT_RELAY.md).

The local synthetic regression is `python -B -m unittest dot_relay.test_relay`. It does not establish a live public HTTPS endpoint or a real ChatGPT Dot connection. Runtime databases and pairing credentials stay outside the source tree.
