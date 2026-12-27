import { MARKUP } from '../page/markup';
import { Start } from './start';

export default function Page() {
  return (
    <>
      <div id="app" data-version={process.env.APP_VERSION} dangerouslySetInnerHTML={{ __html: MARKUP }} />
      <Start />
    </>
  );
}
