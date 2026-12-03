import { lazy, Suspense } from 'react';
import './native-account-settings.css';

// Keep the account UI and its AntD runtime dormant until this native section opens.
export const loadNativeAccountCenter = () => import('../../../page_design/frontend/src/configuration/BusinessServerConnection')
  .then(module => ({ default: module.BusinessServerConnection }));
const AccountCenter = lazy(loadNativeAccountCenter);

export function NativeAccountSettings() {
  return <div className="somnus-native-account-settings">
    <Suspense fallback={<p role="status">正在加载账号中心…</p>}>
      <AccountCenter windowsDesktop />
    </Suspense>
  </div>;
}

type Slots = {
  inject(name: string, setup: () => () => void): () => void;
  register(options: Record<string, unknown>, component: typeof NativeAccountSettings): () => void;
};
export function registerNativeAccountSettings(ctx: { slots: Slots }) {
  return ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'somnus-account-center', order: 5,
    label: () => '账号中心',
  }, NativeAccountSettings));
}
