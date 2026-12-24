#!/bin/sh
# Runs a stand-in agent from inside WSL, through the Node.js of Windows. FAKE_REMOTE names the script.
cd / && exec "$FAKE_NODE" "$FAKE_REMOTE" "$@"
