// node:sqlite returns null-prototype row objects, which React refuses to pass to client components.
export const plain = <T>(rows: T[]): T[] => rows.map((r) => ({ ...(r as object) }) as T);
export const plainOne = <T>(row: T | undefined): T | undefined => (row ? ({ ...(row as object) } as T) : undefined);
