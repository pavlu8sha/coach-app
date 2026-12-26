// Ссылка на чат сбора (#989, 0443): условия Ч1, Ч5-Ч7 из docs/CAMP_CHAT_LINK_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CampChatButton, CampChatSettings } from './CampChat';

const TG = 'https://t.me/+abc';
afterEach(() => vi.unstubAllGlobals());
const settled = () => waitFor(() => expect(fake.rpcCalls('camp_chat_get').length).toBeGreaterThan(0));

describe('родитель', () => {
  it('Ч5: ссылка t.me открывается внутри Telegram, другая — во внешнем браузере', async () => {
    const app = { initData: 'x', openTelegramLink: vi.fn(), openLink: vi.fn() };
    vi.stubGlobal('Telegram', { WebApp: app });
    fake.rpc.camp_chat_get = () => TG;
    const { unmount } = render(<CampChatButton campId="c1" />);
    fireEvent.click(await screen.findByRole('link', { name: 'Перейти в чат сбора' }));
    expect(app.openTelegramLink).toHaveBeenCalledWith(TG);
    expect(fake.rpcCalls('camp_chat_get')).toEqual([{ cid: 'c1' }]);
    unmount();
    fake.rpc.camp_chat_get = () => 'https://chat.whatsapp.com/xyz';
    render(<CampChatButton campId="c1" />);
    fireEvent.click(await screen.findByRole('link', { name: 'Перейти в чат сбора' }));
    expect(app.openLink).toHaveBeenCalledWith('https://chat.whatsapp.com/xyz');
    expect(app.openTelegramLink).toHaveBeenCalledTimes(1);
  });
  it('в браузере это обычная ссылка в новой вкладке', async () => {
    fake.rpc.camp_chat_get = () => TG;
    render(<CampChatButton campId="c1" />);
    const a = await screen.findByRole('link', { name: 'Перейти в чат сбора' });
    expect(a).toHaveAttribute('href', TG);
    expect(a).toHaveAttribute('target', '_blank');
  });
  it.each([
    ['ссылки нет', () => null],
    ['функции еще нет в базе', () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } })],
    ['адрес не https', () => 'javascript:alert(1)'],
  ])('Ч6: %s — ни кнопки, ни ошибки', async (_n, answer) => {
    fake.rpc.camp_chat_get = answer;
    const { container } = render(<CampChatButton campId="c1" />);
    await settled();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
  it('Ч6: сбой чтения — ошибка и «Повторить»', async () => {
    fake.rpc.camp_chat_get = () => ({ error: { message: 'boom' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CampChatButton campId="c1" />);
    expect(await screen.findByText('Не удалось загрузить ссылку на чат сбора.')).toBeInTheDocument();
    fake.rpc.camp_chat_get = () => TG;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('link', { name: 'Перейти в чат сбора' })).toBeInTheDocument();
  });
});

describe('администратор', () => {
  const field = () => screen.findByLabelText('Ссылка на чат');
  const save = () => screen.getByRole('button', { name: 'Сохранить ссылку на чат' });
  it('Ч1: сохраняет, заменяет и убирает ссылку', async () => {
    fake.rpc.camp_chat_get = () => null;
    fake.rpc.camp_chat_set = ({ u }: { u: string }) => u || null;
    render(<CampChatSettings campId="c1" />);
    fireEvent.change(await field(), { target: { value: ` ${TG} ` } });
    fireEvent.click(save());
    expect(await screen.findByText('Ссылка сохранена. Ее видят записанные родители.')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_chat_set')).toEqual([{ cid: 'c1', u: TG }]);
    expect(await field()).toHaveValue(TG);
    expect(save()).toBeDisabled(); // менять нечего
    fireEvent.change(await field(), { target: { value: '' } });
    fireEvent.click(save());
    expect(await screen.findByText('Ссылка убрана.')).toBeInTheDocument();
  });
  it('Ч2: неверный адрес не отправляется', async () => {
    fake.rpc.camp_chat_get = () => null;
    render(<CampChatSettings campId="c1" />);
    fireEvent.change(await field(), { target: { value: 't.me/abc' } });
    expect(screen.getByText('Ссылка должна начинаться с https:// и быть без пробелов.')).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });
  it.each(['https:///', 'https://', 'https://?x=1', 'https://chat', 'https://https://t.me/abc'])('#1487: незавершенный адрес %s не отправляется', async bad => {
    fake.rpc.camp_chat_get = () => TG;
    render(<CampChatSettings campId="c1" />);
    fireEvent.change(await field(), { target: { value: bad } });
    expect(screen.getByText(/^(Укажите полный адрес с именем сайта|Ссылка должна начинаться с https)/)).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.change(await field(), { target: { value: 'https://chat.whatsapp.com/xyz' } });
    expect(screen.queryByText(/Укажите полный адрес/)).toBeNull();
    expect(save()).toBeEnabled();
  });
  it('#1487: пока ссылка сохраняется, поле закрыто; после отказа и повтора работает', async () => {
    let answer!: (x: unknown) => void;
    fake.rpc.camp_chat_get = () => null;
    fake.rpc.camp_chat_set = () => new Promise(ok => { answer = ok; });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CampChatSettings campId="c1" />);
    fireEvent.change(await field(), { target: { value: TG } });
    fireEvent.click(save());
    await waitFor(() => expect(answer).toBeDefined());
    expect(await field()).toBeDisabled();
    answer({ error: { message: 'boom' } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await field()).toBeEnabled();
    expect(await field()).toHaveValue(TG);
    fake.rpc.camp_chat_set = ({ u }: { u: string }) => u;
    fireEvent.click(save());
    expect(await screen.findByText('Ссылка сохранена. Ее видят записанные родители.')).toBeInTheDocument();
    expect(await field()).toBeEnabled();
  });
  it('Ч7: пока ссылка не прочитана, поля и кнопки сохранения нет', async () => {
    fake.rpc.camp_chat_get = () => ({ error: { message: 'boom' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CampChatSettings campId="c1" />);
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Ссылка на чат')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить ссылку на чат' })).toBeNull();
  });
  it('отказ базы: введенное остается в поле', async () => {
    fake.rpc.camp_chat_get = () => TG;
    fake.rpc.camp_chat_set = () => ({ error: { message: 'boom' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CampChatSettings campId="c1" />);
    fireEvent.change(await field(), { target: { value: 'https://t.me/new' } });
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await field()).toHaveValue('https://t.me/new');
  });
});
