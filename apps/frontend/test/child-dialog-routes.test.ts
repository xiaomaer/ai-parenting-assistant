import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Location } from 'react-router';
import {
  childDialogBackground,
  childDialogNavigation,
  isChildDialogPath,
} from '../src/lib/child-dialog-routes.js';

const location = (
  pathname: string,
  state: unknown = null,
  search = '',
): Location => ({ pathname, search, hash: '', state, key: 'fixture' });

test('仅创建编辑地址承载弹窗，档案列表与其他路径不误匹配', () => {
  for (const path of ['/children/new', '/children/fixture/edit'])
    assert.equal(isChildDialogPath(path), true);
  for (const path of [
    '/children',
    '/ask',
    '/account',
    '/children/fixture',
    '/children/new/edit/extra',
  ])
    assert.equal(isChildDialogPath(path), false);
});

test('弹窗保留完整背景地址，内部切换替换同一历史项', () => {
  const background = location('/ask', null, '?child=fixture');
  const first = childDialogNavigation(background);
  assert.equal(first.replace, false);
  assert.equal(first.state.backgroundLocation, background);
  const dialog = location('/children/new', first.state);
  assert.equal(childDialogBackground(dialog), background);
  const next = childDialogNavigation(dialog);
  assert.equal(next.replace, true);
  assert.equal(next.state.backgroundLocation, background);
});

test('档案列表忽略旧弹窗状态，列表打开编辑保留列表背景', () => {
  const list = location('/children', { backgroundLocation: location('/ask') });
  assert.equal(childDialogBackground(list), undefined);
  const navigation = childDialogNavigation(list);
  assert.equal(navigation.replace, false);
  assert.equal(navigation.state.backgroundLocation, list);
  assert.equal(
    childDialogBackground(location('/children/fixture/edit', navigation.state)),
    list,
  );
});

test('直接地址、外站和嵌套编辑背景不伪造成可返回的业务页面', () => {
  assert.equal(childDialogBackground(location('/children/new')), undefined);
  for (const path of [
    '/login',
    '//untrusted.example/ask',
    'https://untrusted.example',
    '/children/new',
    '/children/fixture/edit',
  ]) {
    assert.equal(
      childDialogBackground(
        location('/children/new', { backgroundLocation: location(path) }),
      ),
      undefined,
    );
  }
  assert.equal(
    childDialogBackground(
      location('/ask', { backgroundLocation: location('/account') }),
    ),
    undefined,
  );
});
