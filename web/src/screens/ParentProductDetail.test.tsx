import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { backStack } from '../nav';
import App from '../App';
import ParentOrderForm from './ParentOrderForm';
import { resetStartParam } from '../lib/startParam';

const kids=[{id:'p1',name:'Same name'},{id:'p2',name:'Same name'}];
const paidItem='Игровая форма', one='Новая вещь';
function seed() {
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  fake.db.equipment_catalog=[{kit:paidItem,price:125,valid_from:'2026-01-01'},{kit:one,price:25,valid_from:'2026-01-01'}];
  fake.rpc.eq_kit_sizes=()=>[{kit:paidItem,size:'128',sort:1},{kit:paidItem,size:'140',sort:2},{kit:one,size:'S',sort:1}];
  fake.rpc.eq_product_list=()=>[];
}
const props=()=>({kids,onClose:vi.fn(),onDone:vi.fn(),onStale:vi.fn()});
const detail=()=>within(screen.getByRole('dialog'));
const button=(n:string)=>detail().getByRole('button',{name:n});
const findProduct=async(name:string,label='Каталог: Позиция 1')=>within(await screen.findByRole('group',{name:label})).getByRole('button',{name:new RegExp(name)});
const open=async(name=paidItem,label?:string)=>{const trigger=await findProduct(name,label);fireEvent.click(trigger);return trigger;};
const noWrites=()=>{expect(fake.rpcCalls('eq_parent_create_order')).toEqual([]);expect(fake.rpcCalls('eq_parent_create_batch')).toEqual([]);expect(fake.rpcCalls('eq_parent_edit_order')).toEqual([]);};

describe('#1266 product detail',()=>{
  it('explicit choice only; cancel leaves draft, restores exact trigger focus; quantity clamped and current price unchanged',async()=>{
    seed();render(<ParentOrderForm {...props()}/>);
    const trigger=await open();
    expect(button('Добавить в заказ')).toBeDisabled();
    fireEvent.click(button('128'));fireEvent.click(button('Увеличить количество'));
    expect(detail().getByText('250 ₾')).toBeInTheDocument();
    fireEvent.click(button('Назад'));
    expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(trigger);
    expect(screen.getByLabelText('Позиция 1')).toHaveValue('');
    expect(screen.getByLabelText('Количество 1')).toHaveValue('1');
    fireEvent.click(trigger);fireEvent.click(button('140'));
    for(let i=0;i<12;i++)fireEvent.click(button('Увеличить количество'));
    expect(button('Увеличить количество')).toBeDisabled();
    expect(detail().getByText('1250 ₾')).toBeInTheDocument();
    fireEvent.click(button('Добавить в заказ'));
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByLabelText('Позиция 1')).toHaveValue(paidItem);
    expect(screen.getByLabelText('Размер 1')).toHaveValue('140');expect(screen.getByLabelText('Количество 1')).toHaveValue('10');
    fireEvent.click(trigger);expect(button('140')).toHaveAttribute('aria-pressed','true');expect(button('Увеличить количество')).toBeDisabled();
    for(let i=0;i<10;i++)fireEvent.click(button('Уменьшить количество'));
    expect(button('Уменьшить количество')).toBeDisabled();fireEvent.click(button('Назад'));expect(screen.getByLabelText('Количество 1')).toHaveValue('10');noWrites();
  });
  it('immediate click on a newly committed catalog keeps the focus ticket until explicit Back',async()=>{
    seed();let resolve!: (rows:any[])=>void;fake.rpc.eq_kit_sizes=()=>new Promise(r=>resolve=r);
    render(<ParentOrderForm {...props()}/>);await waitFor(()=>expect(fake.rpcCalls('eq_kit_sizes')).toHaveLength(1));
    let trigger:HTMLButtonElement|null=null;
    const observer=new MutationObserver(()=>{
      const found=Array.from(document.querySelectorAll<HTMLButtonElement>('.ks-shop-product')).find(b=>b.textContent?.includes(paidItem));
      if(found&&!trigger){trigger=found;observer.disconnect();found.click();}
    });
    observer.observe(document.body,{childList:true,subtree:true});
    try {
      await act(async()=>resolve([{kit:paidItem,size:'128',sort:1},{kit:paidItem,size:'140',sort:2}]));
      await screen.findByRole('dialog',{name:paidItem});expect(trigger).not.toBeNull();
      fireEvent.click(button('Назад'));expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(trigger);noWrites();
    }finally{observer.disconnect();}
  });
  it('same-name children and two distinct lines retain independent choices; one size is displayed without a selector, no photo still usable',async()=>{
    seed();render(<ParentOrderForm {...props()}/>);
    await open(one);expect(detail().getByText('Нет фото товара')).toBeInTheDocument();
    expect(detail().getByText('S',{exact:true})).toBeInTheDocument();expect(detail().queryByRole('button',{name:'S'})).toBeNull();
    fireEvent.click(button('Добавить в заказ'));fireEvent.click(screen.getByRole('button',{name:'Добавить вещь'}));
    await open(paidItem,'Каталог: Позиция 2');fireEvent.click(button('128'));fireEvent.click(button('Добавить в заказ'));
    fireEvent.click(screen.getByRole('button',{name:'Добавить еще ребенка'}));
    await open(paidItem,'Каталог: Same name: Позиция 1');fireEvent.click(button('140'));fireEvent.click(button('Увеличить количество'));fireEvent.click(button('Добавить в заказ'));
    expect(screen.getByLabelText('Позиция 1')).toHaveValue(one);
    expect(screen.getByLabelText('Размер 2')).toHaveValue('128');expect(screen.getByLabelText('Same name: Размер 1')).toHaveValue('140');
    expect(screen.getByLabelText('Same name: Количество 1')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button',{name:'Оформить заказ'}));expect(within(screen.getByRole('dialog',{name:'Подтверждение'})).getAllByRole('region',{name:'Same name'})).toHaveLength(2);noWrites();
  });
  it('catalog refresh cannot commit a removed size or removed product; explicit new size required, no stale price',async()=>{
    seed();render(<ParentOrderForm {...props()}/>);await open();fireEvent.click(button('128'));
    let resolve!: (rows:any[])=>void;fake.rpc.eq_kit_sizes=()=>new Promise(r=>resolve=r);
    fake.db.equipment_catalog[0].price=150;fireEvent.click(button('Обновить каталог'));
    await waitFor(()=>expect(fake.rpcCalls('eq_kit_sizes')).toHaveLength(2));expect(button('Добавить в заказ')).toBeDisabled();
    await act(async()=>resolve([{kit:paidItem,size:'140',sort:0},{kit:one,size:'S',sort:0}]));
    expect(await detail().findByText('Размер указан неверно: выберите размер из списка.')).toBeInTheDocument();expect(button('Добавить в заказ')).toBeDisabled();
    fireEvent.click(button('140'));expect(button('Добавить в заказ')).toBeEnabled();expect(detail().getAllByText('150 ₾')).toHaveLength(2);
    fake.db.equipment_catalog=fake.db.equipment_catalog.filter(x=>x.kit!==paidItem);fake.rpc.eq_kit_sizes=()=>[{kit:one,size:'S',sort:0}];
    fireEvent.click(button('Обновить каталог'));expect(await detail().findByText('Этой вещи нет в каталоге.')).toBeInTheDocument();expect(button('Добавить в заказ')).toBeDisabled();
    fireEvent.click(button('Назад'));expect(screen.getByLabelText('Позиция 1')).toHaveValue('');noWrites();
  });
  it('refresh invalidates a previously saved local size without losing the draft or permitting review',async()=>{
    seed();render(<ParentOrderForm {...props()}/>);await open();fireEvent.click(button('128'));fireEvent.click(button('Добавить в заказ'));
    expect(screen.getByRole('button',{name:'Оформить заказ'})).toBeEnabled();
    await open();fake.rpc.eq_kit_sizes=()=>[{kit:paidItem,size:'140',sort:0},{kit:one,size:'S',sort:0}];fireEvent.click(button('Обновить каталог'));
    expect(await detail().findByText('Размер указан неверно: выберите размер из списка.')).toBeInTheDocument();
    fireEvent.click(button('Назад'));expect(screen.getByLabelText('Размер 1')).toHaveValue('128');
    expect(screen.getByRole('button',{name:'Оформить заказ'})).toBeDisabled();expect(screen.getByRole('alert')).toHaveTextContent('Размер указан неверно');noWrites();
  });
  it('a removed child while detail is open invalidates the local slot; late photo cannot reopen it',async()=>{
    seed();const p=props();let resolve!: (rows:any[])=>void;
    fake.rpc.eq_product_list=()=>new Promise(r=>resolve=r);
    const r=render(<ParentOrderForm {...p}/>);const trigger=await open();const focus=vi.spyOn(trigger,'focus');fireEvent.click(button('140'));
    r.rerender(<ParentOrderForm {...p} kids={[kids[1]]}/>);await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
    await act(async()=>resolve([]));expect(screen.queryByRole('dialog')).toBeNull();expect(focus).not.toHaveBeenCalled();noWrites();
  });
  it('real App native Back only returns to same draft; new auth actor cannot receive late old photo or draft',async()=>{
    seed();const auth=mockShellAuth();
    const native={show:vi.fn(),hide:vi.fn(),onClick:vi.fn(),offClick:vi.fn()};
    vi.stubGlobal('Telegram',{WebApp:{initData:'synthetic',ready(){},expand(){},themeParams:{},initDataUnsafe:{start_param:'equipment'},BackButton:native}});
    resetStartParam();
    fake.db.users=[{id:'u',is_admin:false,chosen_role:'parent',club_id:'c1'}];
    fake.db.player_guardians=[{user_id:'u',player_id:'p1',players:{id:'p1',full_name:'Old child'}}];
    fake.rpc.eq_parent_orders=()=>({enabled:true,orders:[]});
    let resolve!: (rows:any[])=>void;fake.rpc.eq_product_list=()=>new Promise(r=>resolve=r);
    try{
      render(<App/>);fireEvent.click(await screen.findByRole('button',{name:'Заказать экипировку'}));const trigger=await open();fireEvent.click(button('140'));expect(detail().queryByRole('button',{name:'Назад'})).toBeNull();
      act(()=>{backStack().invoke();});expect(screen.queryByRole('dialog')).toBeNull();expect(screen.getByLabelText('Позиция 1')).toHaveValue('');
      fireEvent.click(trigger);fireEvent.click(button('128'));const oldFocus=vi.spyOn(trigger,'focus');
      fake.db.users.push({id:'u2',is_admin:false,chosen_role:'parent',club_id:'c2'});fake.db.player_guardians.push({user_id:'u2',player_id:'newp',players:{id:'newp',full_name:'New child'}});
      await auth.change('SIGNED_IN','u2');await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
      await act(async()=>resolve([{product_id:'11111111-1111-4111-8111-111111111111',kit:paidItem,photo_version:'late'}]));
      expect(screen.queryByText('Old child')).toBeNull();expect(screen.queryByRole('dialog')).toBeNull();expect(oldFocus).not.toHaveBeenCalled();noWrites();
    }finally{auth.restore();resetStartParam();}
  });
});
