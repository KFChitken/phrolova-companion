// Her shoes off when she lies in bed: which parts of a model are her shoes. A material named like shoes goes whole;
// in a material of trims (metal fittings, soles) only the pieces that hang on her feet alone go, such as the heel
// on 弗洛洛's stocking foot (her belt buckles are in the same material). What is under them, her foot, stays.

/** A material that is all shoe: shoes, boots, heels, sandals */
export const isShoeMaterial = (name: string): boolean => /shoe|boot|heel|sandal|靴|鞋|ブーツ|ヒール|サンダル/i.test(name);
/** A material of trims, some of which may be on her shoes */
export const isTrimMaterial = (name: string): boolean => /metal|sliver|silver|gold|sole|金属|メタル|金|銀|银/i.test(name);
/** A bone of her foot (ankle, toes), not its IK */
export const isFootBone = (name: string): boolean => /^[左右](足首|足先|つま先)/.test(name) && !/IK|ＩＫ/i.test(name);

/**
 * Splits a list of triangles (three vertex indices each) into those that stay and those on her feet alone: every
 * corner moved most by a foot bone. Both keep their order.
 */
export function splitFeet(indices: ArrayLike<number>, onFoot: (vertex: number) => boolean): { keep: number[]; feet: number[] } {
    const keep: number[] = [];
    const feet: number[] = [];
    for (let i = 0; i + 2 < indices.length; i += 3) {
        const a = indices[i]!;
        const b = indices[i + 1]!;
        const c = indices[i + 2]!;
        (onFoot(a) && onFoot(b) && onFoot(c) ? feet : keep).push(a, b, c);
    }
    return { keep, feet };
}
