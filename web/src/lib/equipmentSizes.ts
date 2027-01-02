/** Позиция без выбора размера (шапка, носки, гетры): в списке размеров клуба одна запись «Единый». */
export const ONE_SIZE = 'Единый'; // значение размера из базы, не переводится
export const isOneSize = (list: string[] | undefined) => !!list && list.length === 1 && list[0] === ONE_SIZE;
