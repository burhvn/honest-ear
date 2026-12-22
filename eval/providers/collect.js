// Shared rules for when a clip is finished, so every provider is stopped the same way:
// a final result after the learner's last word (plus a reply, if it speaks), then a short settle.
const SETTLE_MS = 700;
const GIVE_UP_MS = 10000;

export function collect(open, clip, { needsReply = false, startupMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const finals = [];
    let replyAt = null, spokeOver = false, done = false, settle, cleanup;
    const close = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(settle); clearTimeout(deadline);
      cleanup?.();
      fn(value);
    };
    const finish = () => close(resolve, { finals, ...(needsReply && { replyAt, spokeOver }) });
    const maybe = () => {
      clearTimeout(settle);
      const heardAll = finals.some((f) => f.at >= clip.bounds.end && f.text.trim());
      if (heardAll && (!needsReply || replyAt != null)) settle = setTimeout(finish, SETTLE_MS);
    };
    // Running out of time isn't an error if something came back: score what we have.
    const deadline = setTimeout(
      () => (finals.length ? finish() : close(reject, new Error('No transcript came back in time'))),
      startupMs + clip.bounds.end + GIVE_UP_MS,
    );
    cleanup = open({
      finish,
      fail: (e) => close(reject, e),
      final: (text, at, more) => { finals.push({ text: text || '', at: Math.round(at), ...more }); maybe(); },
      reply: (at) => { if (at < clip.bounds.end) spokeOver = true; else if (replyAt == null) { replyAt = Math.round(at); maybe(); } },
    });
  });
}
