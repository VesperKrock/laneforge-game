import actor1 from '../assets/visuals/Actor1_1.png?url';
import actor2 from '../assets/visuals/Actor2_1.png?url';
import actor3 from '../assets/visuals/Actor2_4.png?url';
import actor4 from '../assets/visuals/Actor2_7.png?url';
import actor5 from '../assets/visuals/Actor3_6.png?url';
import { APPEARANCES, DEFAULT_APPEARANCE } from './Appearance';
import type { AppearanceId } from './Appearance';

export type VisualPoint = readonly [number, number];
interface HandAnchors { readonly main: VisualPoint; readonly support: VisualPoint }
interface EquipmentAnchors {
  readonly chest: VisualPoint; readonly shoulder: VisualPoint; readonly hip: VisualPoint;
}
interface CharacterVisualDefinition {
  readonly appearanceId: AppearanceId; readonly name: string; readonly source: string; readonly texture: string;
  readonly frame: VisualPoint; readonly layout: VisualPoint; readonly origin: VisualPoint;
  readonly scale: number; readonly offset: VisualPoint; readonly nativeFacing: 'left' | 'right';
  readonly idle: readonly number[]; readonly swing: readonly number[]; readonly thrust: readonly number[]; readonly brace: readonly number[];
  readonly anchors: Readonly<Record<number, HandAnchors>>;
  readonly equipmentAnchors: Readonly<Record<number, EquipmentAnchors>>;
  readonly gripRectangle: readonly [number, number, number, number]; readonly gripScale: number;
}
// Reuses the reviewed local audit; points are measured per actor, in its 64x64 frame.
function character(id: AppearanceId, source: string, main: readonly VisualPoint[], support: readonly VisualPoint[], gripY: number, idleOffsets: VisualPoint,
  equipment: readonly (readonly [VisualPoint, VisualPoint, VisualPoint])[]): CharacterVisualDefinition {
  const anchors: Record<number, HandAnchors> = {};
  const equipmentAnchors: Record<number, EquipmentAnchors> = {};
  const freezePoint = (point: VisualPoint): VisualPoint => Object.freeze([...point]) as VisualPoint;
  for (const [i, frame] of [0, 3, 4, 12, 13].entries()) {
    anchors[frame] = Object.freeze({ main: freezePoint(main[i]), support: freezePoint(support[i]) });
    const [chest, shoulder, hip] = equipment[i];
    equipmentAnchors[frame] = Object.freeze({ chest: freezePoint(chest), shoulder: freezePoint(shoulder), hip: freezePoint(hip) });
  }
  for (const [i, dy] of idleOffsets.entries()) {
    const shift = ([x, y]: VisualPoint) => freezePoint([x, y + dy]);
    const { chest, shoulder, hip } = equipmentAnchors[0];
    anchors[i + 1] = Object.freeze({ main: shift(main[0]), support: shift(support[0]) });
    equipmentAnchors[i + 1] = Object.freeze({ chest: shift(chest), shoulder: shift(shoulder), hip: shift(hip) });
  }
  anchors[5] = anchors[4]; anchors[14] = anchors[13]; // Audited pixel-identical hold frames.
  equipmentAnchors[5] = equipmentAnchors[4]; equipmentAnchors[14] = equipmentAnchors[13];
  return Object.freeze({ appearanceId: id, name: APPEARANCES.find(a => a.id === id)!.name, source,
    texture: id === DEFAULT_APPEARANCE ? 'lf-actor' : `lf-${id}`,
    frame: freezePoint([64, 64]), layout: freezePoint([9, 6]), origin: freezePoint([32, 64]),
    scale: 1, offset: freezePoint([0, 0]), nativeFacing: 'left',
    idle: Object.freeze([0, 1, 2, 1]), swing: Object.freeze([12, 13, 14]), thrust: Object.freeze([3, 4, 5]), brace: Object.freeze([12, 12, 12]),
    anchors: Object.freeze(anchors), equipmentAnchors: Object.freeze(equipmentAnchors),
    gripRectangle: Object.freeze([259, gripY, 10, 11] as const), gripScale: .72,
  });
}
export const CHARACTER_VISUALS: Readonly<Record<AppearanceId, CharacterVisualDefinition>> = Object.freeze({
  // Each triple locates the chest, visible shoulder and belt on frames 0, 3, 4, 12 and 13.
  actor_1_1: character('actor_1_1', actor1, [[21,46],[19,43],[8,43],[21,46],[13,50]], [[35,50],[31,43],[38,47],[35,50],[38,47]], 38, [2,3],
    [[[26,42],[36,39],[25,51]], [[25,46],[34,41],[24,53]], [[25,43],[36,39],[26,52]], [[25,46],[34,41],[24,53]], [[22,43],[35,40],[26,53]]]),
  actor_2_1: character('actor_2_1', actor2, [[21,45],[19,41],[8,41],[21,43],[13,48]], [[35,48],[31,42],[38,45],[34,45],[38,45]], 36, [1,2],
    [[[25,41],[36,39],[24,50]], [[24,44],[33,40],[23,52]], [[26,41],[38,38],[25,51]], [[24,44],[33,40],[23,52]], [[23,41],[36,39],[26,52]]]),
  actor_2_4: character('actor_2_4', actor3, [[20,45],[19,40],[7,40],[20,42],[13,49]], [[34,47],[31,41],[37,44],[33,44],[37,44]], 35, [1,2],
    [[[23,40],[35,37],[23,49]], [[24,43],[32,40],[23,51]], [[25,40],[36,37],[25,50]], [[23,43],[33,40],[22,51]], [[23,41],[35,37],[25,51]]]),
  actor_2_7: character('actor_2_7', actor4, [[20,44],[20,41],[8,41],[20,43],[13,48]], [[36,47],[30,44],[37,45],[32,46],[37,45]], 36, [1,2],
    [[[25,43],[37,40],[24,51]], [[24,45],[33,42],[24,52]], [[25,42],[37,39],[24,51]], [[24,45],[33,42],[24,52]], [[23,43],[37,40],[25,51]]]),
  actor_3_6: character('actor_3_6', actor5, [[20,45],[19,41],[8,41],[20,43],[13,49]], [[36,45],[29,43],[38,44],[31,46],[38,44]], 36, [1,2],
    [[[23,41],[34,39],[23,49]], [[24,44],[31,41],[22,51]], [[23,41],[36,38],[24,50]], [[23,44],[32,41],[22,51]], [[22,42],[35,38],[25,51]]]),
});
