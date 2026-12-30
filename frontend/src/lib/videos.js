/**
 * The videos of one interview in the order of its questions: [{id, index, part, name, question, clip}].
 * A redo is an interview of its own on this device, so its video is found by the redo's id.
 */
export function videosOf(clientId, results, clips) {
  const find = (interview, index, part) => (interview ? clips.find(c => c.interview === interview && c.index === index && c.part === part) : null)
  return results.flatMap((r, i) => [
    { part: 'main', name: `Question ${i + 1}`, question: r.question, clip: find(clientId, r.index, 'main') },
    { part: 'follow-up', name: `Question ${i + 1}, follow-up`, question: r.follow_up?.question || '', clip: find(clientId, r.index, 'follow-up') },
    ...r.redos.map(x => ({ part: 'main', name: `Question ${i + 1}, redo ${x.attempt}`, question: r.question, clip: find(x.client_id, 0, 'main') })),
  ].filter(v => v.clip).map(v => ({ ...v, id: v.clip.id, index: r.index })))
}
