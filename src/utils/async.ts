export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Aplica `fn` a cada elemento con un maximo de `limit` ejecuciones simultaneas.
 * Nunca rechaza: devuelve el resultado de cada elemento en el mismo orden.
 */
export async function mapSettled<T, R>(
    items: readonly T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
    const results: PromiseSettledResult<R>[] = new Array(items.length);
    let next = 0;

    const runner = async () => {
        while (next < items.length) {
            const index = next++;
            try {
                results[index] = { status: 'fulfilled', value: await fn(items[index]!, index) };
            } catch (reason) {
                results[index] = { status: 'rejected', reason };
            }
        }
    };

    const workers = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: workers }, runner));

    return results;
}
