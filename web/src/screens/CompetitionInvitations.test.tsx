import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import { OrganizerCompetitionInvitations, ParentCompetitionInvitations } from './CompetitionInvitations';
import { createCompetitionInvitationMock } from '../test/competitionInvitationsMock';
const click=async(name:string)=>fireEvent.click(await screen.findByRole('button',{name}));
afterEach(()=>setLangForTests(null));

it('manual selection and preview preserve selected children across a filter, then publish only chosen rows',async()=>{
  const adapter=createCompetitionInvitationMock({empty:true});
  render(<OrganizerCompetitionInvitations adapter={adapter}/>);
  await click('Новое приглашение');
  await click('Существующий турнир');
  fireEvent.change(screen.getByLabelText('Турнир'),{target:{value:'synthetic-tournament'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/Demo Player A/}));
  fireEvent.change(screen.getByRole('combobox',{name:'Группа'}),{target:{value:'U11 B'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/Demo Player B/}));
  expect(screen.getByText('Выбрано: 2')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox',{name:'Группа'}),{target:{value:''}});
  expect(screen.getByRole('checkbox',{name:/Demo Player A/})).toBeChecked();
  expect(screen.getByRole('checkbox',{name:/Demo Player C/})).not.toBeChecked();
  await click('Предпросмотр приглашений');
  expect(await screen.findByRole('heading',{name:'Предпросмотр приглашений'})).toBeInTheDocument();
  expect(screen.getByText('Demo Player A')).toBeInTheDocument();
  expect(screen.getByText('Demo Player B')).toBeInTheDocument();
  expect(screen.queryByText('Demo Player C')).toBeNull();
  await click('Опубликовать приглашения');
  expect(await screen.findByRole('heading',{name:'Ответы на приглашения'})).toBeInTheDocument();
  expect((await adapter.organizer()).cards[0].rows.map(r=>r.child.id)).toEqual(['synthetic-a','synthetic-b']);
  expect(screen.getByRole('status')).toHaveTextContent('Приглашения опубликованы в приложении');
});

it('standalone competition can be previewed without selecting or creating a tournament',async()=>{
  const adapter=createCompetitionInvitationMock({empty:true});
  render(<OrganizerCompetitionInvitations adapter={adapter}/>);
  await click('Новое приглашение');
  expect(screen.queryByLabelText('Турнир')).toBeNull();
  for(const [label,value] of [['Название','Standalone Demo'],['Дата начала','2027-01-20'],['Место','Demo pitch'],['Условия участия','Conditions']]) {
    const input=screen.getAllByLabelText(label).find(el=>el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement)!;
    fireEvent.change(input,{target:{value}});
  }
  fireEvent.click(screen.getByRole('checkbox',{name:/Demo Player C/}));
  await click('Предпросмотр приглашений');
  expect(await screen.findByText('Standalone Demo')).toBeInTheDocument();
  expect(screen.getByText('Demo Player C')).toBeInTheDocument();
  expect(screen.getAllByText('Нет связи').length).toBeGreaterThan(0);
  await click('Опубликовать приглашения');
  await screen.findByRole('heading',{name:'Ответы на приглашения'});
  expect((await adapter.organizer()).cards[0].tournamentId).toBeNull();
});

it('shows material changes before publish, keeps old answers in history and asks for reconfirmation',async()=>{
  const adapter=createCompetitionInvitationMock();
  const org=render(<OrganizerCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Winter Demo Cup'));
  await click('Изменить условия');
  fireEvent.change(screen.getByLabelText('Место'),{target:{value:'Updated Demo Pitch'}});
  await click('Предпросмотр приглашений');
  expect(await screen.findByRole('heading',{name:'Изменились условия участия'})).toBeInTheDocument();
  expect(screen.getByText('Demo Pitch → Updated Demo Pitch')).toBeInTheDocument();
  await click('Опубликовать изменения');
  await screen.findByRole('heading',{name:'Ответы на приглашения'});
  const updated=(await adapter.organizer()).cards[0];
  expect(updated.rows.every(r=>r.answer===null)).toBe(true);
  expect(updated.rows[0].history[0].answer).toBe('yes');
  org.unmount();
  render(<ParentCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Demo Player A'));
  expect(await screen.findByText('Пожалуйста, подтвердите участие заново.')).toBeInTheDocument();
  expect(screen.getByText(/Версия 1.*Участвуем/)).toBeInTheDocument();
});

it('family responds for a specific child, reviews confirmation, can edit, and sibling stays independent',async()=>{
  const adapter=createCompetitionInvitationMock();
  render(<ParentCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Demo Player A'));
  await click('Не участвуем');
  expect(screen.getByRole('heading',{name:'Подтвердите ответ'})).toBeInTheDocument();
  expect(screen.getAllByText('Demo Player A').length).toBeGreaterThan(0);
  await click('Сохранить ответ');
  expect(await screen.findByRole('status')).toHaveTextContent('Ответ сохранен');
  await click('Участвуем');
  await click('Сохранить ответ');
  await waitFor(async()=>expect((await adapter.family()).find(x=>x.childName==='Demo Player A')?.answer).toBe('yes'));
  expect((await adapter.family()).find(x=>x.childName==='Demo Player B')?.answer).toBe('no');
  fireEvent.click(await screen.findByRole('button',{name:/Назад/}));
  expect(await screen.findByText('Demo Player B')).toBeInTheDocument();
});

it('deadline closed leaves answer visible and prevents actions',async()=>{
  render(<ParentCompetitionInvitations adapter={createCompetitionInvitationMock({expired:true})}/>);
  fireEvent.click(await screen.findByText('Demo Player A'));
  expect(screen.getByText('Срок ответа истек')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Изменить ответ'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Не участвуем'})).toBeNull();
});

it('separates initial loading/error and supports retry',async()=>{
  const adapter=createCompetitionInvitationMock();const load=vi.spyOn(adapter,'family').mockRejectedValueOnce(new Error('mock'));
  render(<ParentCompetitionInvitations adapter={adapter}/>);
  expect(screen.getByRole('status')).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Пока нет приглашений')).toBeNull();
  await click('Повторить загрузку');
  expect(await screen.findByText('Demo Player A')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});

it.each([['ru','Приглашения на соревнования'],['en','Competition invitations'],['ka','შეჯიბრებებზე მოწვევები']] as const)('family list is localized (%s)',async(lang,title)=>{
  setLangForTests(lang);
  render(<ParentCompetitionInvitations adapter={createCompetitionInvitationMock()}/>);
  expect(await screen.findByText('Demo Player A')).toBeInTheDocument();
  expect(screen.getByRole('heading',{name:title})).toBeInTheDocument();
});


const deferred = () => {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
};

it('leaving organizer form while mock preview loads never reopens the old preview', async () => {
  const adapter = createCompetitionInvitationMock();
  const gate = deferred(), preview = adapter.preview.bind(adapter);
  const pending = vi.spyOn(adapter, 'preview').mockImplementationOnce(async draft => {
    await gate.promise;
    return preview(draft);
  });
  render(<OrganizerCompetitionInvitations adapter={adapter}/>);
  await click('Новое приглашение');
  await click('Существующий турнир');
  fireEvent.change(screen.getByLabelText('Турнир'),{target:{value:'synthetic-tournament'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/Demo Player A/}));
  await click('Предпросмотр приглашений');
  expect(pending).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', {name:/Назад/}));
  expect(screen.getByRole('heading', {name:'Приглашения на соревнования'})).toBeInTheDocument();
  await act(async () => { gate.release(); await pending.mock.results[0].value; });
  expect(screen.getByRole('heading', {name:'Приглашения на соревнования'})).toBeInTheDocument();
  expect(screen.queryByRole('heading', {name:'Предпросмотр приглашений'})).toBeNull();
  await click('Новое приглашение');
  expect(screen.getByRole('heading', {name:'Новое приглашение'})).toBeInTheDocument();
});

it('delayed answer for child A updates only A and never shows a success notice on child B', async () => {
  const adapter = createCompetitionInvitationMock();
  const gate = deferred(), reply = adapter.reply.bind(adapter);
  const pending = vi.spyOn(adapter, 'reply').mockImplementationOnce(async (invite, answer) => {
    await gate.promise;
    return reply(invite, answer);
  });
  render(<ParentCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Demo Player A'));
  await click('Не участвуем');
  await click('Сохранить ответ');
  expect(pending).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', {name:/Назад/}));
  fireEvent.click(await screen.findByText('Demo Player B'));
  expect(screen.getByRole('heading', {name:'Demo Player B'})).toBeInTheDocument();
  await act(async () => { gate.release(); await pending.mock.results[0].value; });
  expect(screen.getByRole('heading', {name:'Demo Player B'})).toBeInTheDocument();
  expect(screen.queryByText('Ответ сохранен')).toBeNull();
  expect(screen.getByRole('button', {name:'Участвуем'})).toBeEnabled();
  const actual = await adapter.family();
  expect(actual.find(r=>r.childName==='Demo Player A')?.answer).toBe('no');
  expect(actual.find(r=>r.childName==='Demo Player A')?.history.at(-1)?.answer).toBe('yes');
  expect(actual.find(r=>r.childName==='Demo Player B')?.answer).toBe('no');
  fireEvent.click(screen.getByRole('button', {name:/Назад/}));
  fireEvent.click(await screen.findByText('Demo Player A'));
  expect(screen.getByRole('button', {name:'Не участвуем'})).toBeDisabled();
  expect(screen.queryByText('Ответ сохранен')).toBeNull();
});

it('mock preview failure leaves form retryable', async () => {
  const adapter = createCompetitionInvitationMock();
  const spy = vi.spyOn(adapter, 'preview').mockRejectedValueOnce(new Error('mock'));
  render(<OrganizerCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Winter Demo Cup'));
  await click('Изменить условия');
  await click('Предпросмотр приглашений');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('heading', {name:'Изменение приглашения'})).toBeInTheDocument();
  await click('Предпросмотр приглашений');
  expect(await screen.findByRole('heading', {name:'Предпросмотр приглашений'})).toBeInTheDocument();
  expect(spy).toHaveBeenCalledTimes(2);
});

it('mock reply failure keeps chosen confirmation retryable and then shows success on the same child', async () => {
  const adapter = createCompetitionInvitationMock();
  const spy = vi.spyOn(adapter, 'reply').mockRejectedValueOnce(new Error('mock'));
  render(<ParentCompetitionInvitations adapter={adapter}/>);
  fireEvent.click(await screen.findByText('Demo Player A'));
  await click('Не участвуем');
  await click('Сохранить ответ');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('heading', {name:'Подтвердите ответ'})).toBeInTheDocument();
  await click('Сохранить ответ');
  expect(await screen.findByRole('status')).toHaveTextContent('Ответ сохранен');
  expect(spy).toHaveBeenCalledTimes(2);
});

it('expanded participation terms preserve typed value and accessible label when collapsed',async()=>{
 render(<OrganizerCompetitionInvitations adapter={createCompetitionInvitationMock({empty:true})}/>);
 await click('Новое приглашение');
 const label='Условия участия';
 const textarea=screen.getByRole('textbox',{name:label});
 fireEvent.change(textarea,{target:{value:'One line\nSecond line'}});
 await click('Развернуть на весь экран');
 expect(screen.getByRole('dialog',{name:label})).toBeVisible();
 expect(screen.getByRole('textbox',{name:label})).toHaveValue('One line\nSecond line');
 fireEvent.change(screen.getByRole('textbox',{name:label}),{target:{value:'Updated multiline\nSynthetic'}});
 await click('Свернуть');
 expect(screen.getByRole('textbox',{name:label})).toHaveValue('Updated multiline\nSynthetic');
});
