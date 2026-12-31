import assert from 'node:assert/strict';
import {test} from 'node:test';
import {suggest, voiceName, VOICES} from '../src/voices.ts';

test('voice names always follow the script character', () => {
  assert.equal(voiceName('Mira'), 'mira-voice'); assert.equal(voiceName('Old Keeper', 'Very Angry'), 'old-keeper-very-angry');
  assert.throws(() => voiceName('कृष्ण'), /English letters/);
});
test('suggestions respect gender, traits, pitch and voices already used', () => {
  assert.equal(new Set(VOICES.map((v) => v.name)).size, 28);
  const calm = suggest('male', ['calm', 'wise'], 'mid-low'); assert.ok(calm.every((v) => v.gender !== 'female'));
  assert.ok(['Algieba', 'Schedar'].includes(calm[0].name)); assert.notEqual(suggest('male', ['calm', 'wise'], 'mid-low', [calm[0].name])[0].name, calm[0].name);
  assert.ok(['Alnilam', 'Orus'].includes(suggest('male', ['heroic'], 'mid-low')[0].name)); assert.equal(suggest('male', ['fierce', 'old'], 'low')[0].name, 'Algenib');
});
