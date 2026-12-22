#!/usr/bin/env node
// JK3DA PDF Studio — stdio-Brücke für Claude Desktop.
//
// Claude Desktop startet lokale MCP-Server über stdin/stdout. Dieses Skript
// leitet jede JSON-RPC-Zeile an den MCP-Server der laufenden App weiter
// (http://127.0.0.1:<JK3DA_PORT>/mcp, Bearer <JK3DA_TOKEN>) und schreibt die
// Antworten zurück. Keine Abhängigkeiten, kein Netzwerk außer localhost.
//
// Start (siehe Claude-Steuerung in der App):
//   "JK3DA PDF Studio.exe" <dieses Skript>   mit ELECTRON_RUN_AS_NODE=1
// oder mit einem installierten Node:  node jk3da-mcp-stdio.cjs

'use strict'

const port = Number(process.env.JK3DA_PORT || 47821)
const token = process.env.JK3DA_TOKEN || ''
const url = `http://127.0.0.1:${port}/mcp`

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

function errorFor(msg, text) {
  if (msg && msg.id !== undefined && msg.id !== null) {
    write({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: text } })
  }
}

async function forward(line) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`
      },
      body: line
    })
    if (res.status === 202) return
    const body = await res.text()
    if (!res.ok) {
      errorFor(msg, res.status === 401 ? 'JK3DA PDF Studio: wrong token — copy the config again from Werkzeuge → Claude-Steuerung.' : `JK3DA PDF Studio: HTTP ${res.status} ${body}`)
      return
    }
    if (body.trim()) process.stdout.write(body.trim() + '\n')
  } catch {
    errorFor(msg, 'JK3DA PDF Studio is not running, or Claude control is turned off (Werkzeuge → Claude-Steuerung).')
  }
}

let buf = ''
const inflight = new Set()
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (line) {
      const p = forward(line).finally(() => inflight.delete(p))
      inflight.add(p)
    }
  }
})
// Erst beenden, wenn alle offenen Anfragen beantwortet sind.
process.stdin.on('end', () => {
  void Promise.allSettled([...inflight]).then(() => process.exit(0))
})
