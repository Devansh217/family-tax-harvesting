// The animation features (layout, gestures, exit) load in their own chunk after first paint; until they arrive,
// every m.* element renders at its final state. Imported only through loadFeatures in motion.ts.
export { domMax as default } from 'motion/react';
