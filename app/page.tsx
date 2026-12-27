import { MARKUP } from '../page/markup';
import { Start } from './start';

export default function Page() {
  return (
    <>
      <div id="app" dangerouslySetInnerHTML={{ __html: MARKUP }} />
      <Start />
    </>
  );
}
