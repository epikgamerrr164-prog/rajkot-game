# human_male.glb

- Quaternius, [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html), Standard: SuperHero_Male, eyes, brows, hair and skin textures, Hair_SimpleParted and armature (CC0).
- Quaternius, [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html), Standard: 15 in-place skeletal actions (CC0). These use the native Quaternius skeleton, not Mixamo.

Local Blender adaptation: bound hair to Head, fitted weighted garments to the body, added hems, sneakers, soles and laces, removed covered faces, generated fabric maps and packed JPEG textures. The athletic body and painted face are stylized.

# npc_male.glb & npc_female.glb

Derived locally via `scripts/prepare_npc_blender.py` from `human_male.glb` (CC0) with mesh decimation (~7.2k tris vs ~24.8k), `512 px` packed textures, core locomotion/sitting clips, and normalized clothing/skin/hair material slots. `npc_female.glb` adapts torso/hip proportions, adds a draped kurti tunic hem, and attaches a Head-weighted hair bun/tail.

## Replacing the model

Import a licensed character into Blender. Retarget the actions to its skeleton before export. Use meters, feet at the origin, front toward Blender -Y, Z up. Keep the action names listed in `src/player/CharacterRig.ts` under STATE_CLIPS except Turn_Left and Turn_Right, generated at runtime from idle. Preserve `thigh_l`, `thigh_r`, `calf_l`, `calf_r` for those steps. Keep material names listed in SLOT_MATERIALS. Export glTF Binary with skins, +Y up, materials, embedded textures and animations (Actions, sampled), to `public/models/character/human_male.glb`. Adjust the seated pelvis offset in VehicleManager.createSeatMount to the new Driving_Loop pose. Update credits and license, then run `npm run build` and check `window.__RAJKOT_GAME__.getCharacterState()` in the browser.
