# Vehicle asset ledger

No downloaded vehicle models or sampled audio are included yet.
`manifest.json` is the authoritative registration list and currently has
no active vehicle asset. Existing procedural models are legacy project
geometry, not realistic licensed replacements.

The new shift and skid sounds are synthesized with Web Audio in
`src/audio/SoundEngine.ts`; engine/horn/impact sounds remain synthesized.
They are not recordings of branded vehicles.

Local decoder runtime files are copied from Three.js 0.174.x:

- Basis Universal transcoder — Binomial LLC, Apache-2.0.
  https://github.com/BinomialLLC/basis_universal
  License: `decoders/basis/LICENSE`.
- Draco decoder — Google, Apache-2.0.
  https://github.com/google/draco
  License: `decoders/draco/LICENSE`.
- Meshoptimizer decoder is bundled through the Three.js dependency;
  meshoptimizer by Arseny Kapoulkine, MIT.
  https://github.com/zeux/meshoptimizer

For every future model record the original author, exact asset-page URL,
license text, modification notes and original archive checksum. Include
CC-BY credit in this ledger and distribute any required attribution.
