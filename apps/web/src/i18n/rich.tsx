import { Fragment, type ReactNode } from 'react';

/**
 * Turns the marked stretches of a translated text into elements. The languages put a link or a
 * bold word in different places of the sentence, so the sentence is translated as a whole:
 *
 *   rich(t('Add it to the <a>catalogue</a> first.'), { a: (text) => <Link href="...">{text}</Link> })
 */
export function rich(text: string, elements: Record<string, (content: string) => ReactNode>): ReactNode {
  const pieces = text.split(/<(\w+)>([\s\S]*?)<\/\1>/);
  return pieces.map((piece, i) => {
    if (i % 3 === 0) return piece;
    if (i % 3 === 1) return null;
    const draw = elements[pieces[i - 1]!];
    return <Fragment key={i}>{draw ? draw(piece) : piece}</Fragment>;
  });
}
