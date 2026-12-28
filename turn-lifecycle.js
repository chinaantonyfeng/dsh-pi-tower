/**
 * Client-disconnect detection for a streaming HTTP response.
 *
 * `req.on('close')` is useless here: the request body is already fully read
 * (readBody) before a chat handler would attach such a listener, and Node
 * emits `close` on the request as soon as it is complete. A listener added
 * afterwards never fires — the browser could walk away and the server would
 * never know. `res` stays open for the whole turn instead: it closes either
 * because we ended it normally (`res.writableEnded === true`) or because the
 * browser/socket went away mid-turn. Only the latter is a disconnect.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {() => void} handler called at most once when the client left early
 * @returns {() => void} detach
 */
export function onClientDisconnect(res, handler) {
  let fired = false
  const listener = () => {
    if (fired || res.writableEnded) return
    fired = true
    handler()
  }
  res.on('close', listener)
  return () => res.off('close', listener)
}
