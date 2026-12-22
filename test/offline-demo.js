// The real page and server against the fake AssemblyAI. For checking the interface without a key.
// Any sound on the microphone moves the script along. It isn't listening to you.
import { fakeAssemblyAI } from './fake-aai.js';

const T = '¿Dónde está la biblioteca?';
const script = [
  { primary: 'How do I ask where the library is?', ear: '', start: { phrase: T, meaning: 'Where is the library?' } },
  { primary: T, ear: '¿Dónde es la biblioteca?', check: true },          // tidied up: caught by the second ear
  { primary: '¿Dónde es la biblioteca?', ear: '¿Dónde es la biblioteca?' }, // unchecked "Perfect!": held back
  { primary: T, ear: T, check: true },
];
const rehearsal = [
  { primary: "I'm viewing a flat in Madrid tomorrow", ear: '', reply: 'Hola, buenos días. ¿Vienes a ver el piso?' },
  { primary: 'Sí, hola, quiero ver el piso', ear: '', reply: 'Muy bien. Pasa, por favor. ¿Tienes trabajo?' },
  { primary: 'Wait, how do I say I have a contract?', ear: '', reply: 'You can say: tengo un contrato. Now tell him.' },
  { primary: 'Sí, tengo un contrato', ear: '', reply: 'Perfecto. La fianza son dos meses.' },
];
const fake = await fakeAssemblyAI({ script: process.argv[2] === 'rehearsal' ? rehearsal : script, turnMs: 2500 });
Object.assign(process.env, fake.env);
await import('../server.js');
