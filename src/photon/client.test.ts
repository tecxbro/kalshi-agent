import assert from 'node:assert/strict';
import test from 'node:test';
import { Emoji } from 'spectrum-ts';
import { imessage } from 'spectrum-ts/providers/imessage';
import { mapIncomingEffect, reactionToEmoji, resolvePhotonEffect } from './client.js';

test('maps all standard reactions to native tapback emoji', () => {
  assert.equal(reactionToEmoji({ type: 'love' }), Emoji.love);
  assert.equal(reactionToEmoji({ type: 'like' }), Emoji.like);
  assert.equal(reactionToEmoji({ type: 'dislike' }), Emoji.dislike);
  assert.equal(reactionToEmoji({ type: 'laugh' }), Emoji.laugh);
  assert.equal(reactionToEmoji({ type: 'emphasize' }), Emoji.emphasize);
  assert.equal(reactionToEmoji({ type: 'question' }), Emoji.question);
});

test('preserves custom emoji and rejects empty values', () => {
  assert.equal(reactionToEmoji({ type: 'custom', emoji: '🔥' }), '🔥');
  assert.throws(() => reactionToEmoji({ type: 'custom', emoji: '  ' }));
});

test('maps every Linq effect alias to Photon', () => {
  assert.equal(resolvePhotonEffect('confetti'), imessage.effect.message.confetti);
  assert.equal(resolvePhotonEffect('fireworks'), imessage.effect.message.fireworks);
  assert.equal(resolvePhotonEffect('lasers'), imessage.effect.message.lasers);
  assert.equal(resolvePhotonEffect('sparkles'), imessage.effect.message.sparkles);
  assert.equal(resolvePhotonEffect('celebration'), imessage.effect.message.celebration);
  assert.equal(resolvePhotonEffect('hearts'), imessage.effect.message.heart);
  assert.equal(resolvePhotonEffect('love'), imessage.effect.message.heart);
  assert.equal(resolvePhotonEffect('balloons'), imessage.effect.message.balloons);
  assert.equal(resolvePhotonEffect('happy_birthday'), imessage.effect.message.celebration);
  assert.equal(resolvePhotonEffect('echo'), imessage.effect.message.echo);
  assert.equal(resolvePhotonEffect('spotlight'), imessage.effect.message.spotlight);
  assert.equal(resolvePhotonEffect('slam'), imessage.effect.message.slam);
  assert.equal(resolvePhotonEffect('loud'), imessage.effect.message.loud);
  assert.equal(resolvePhotonEffect('gentle'), imessage.effect.message.gentle);
  assert.equal(resolvePhotonEffect('invisible_ink'), imessage.effect.message.invisible);
  assert.equal(resolvePhotonEffect('unknown'), undefined);
});

test('maps incoming Photon effect identifiers', () => {
  assert.deepEqual(mapIncomingEffect('com.apple.messages.effect.CKConfettiEffect'), {
    type: 'screen',
    name: 'confetti',
  });
  assert.deepEqual(mapIncomingEffect('com.apple.MobileSMS.expressivesend.invisibleink'), {
    type: 'bubble',
    name: 'invisible_ink',
  });
  assert.equal(mapIncomingEffect('unknown'), undefined);
});
