-- Дополнительные функции управления партией и выхода игрока.
-- Выполнить один раз в Supabase Dashboard -> SQL Editor.

create or replace function public.admin_end_game(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room_id and m.user_id = auth.uid() and m.role = 'admin'
  ) then
    raise exception 'Требуются права администратора';
  end if;

  update public.rooms set status = 'ended'
  where id = p_room_id and status <> 'ended';
  if not found then
    raise exception 'Партия уже завершена или комната не найдена';
  end if;
end;
$$;

create or replace function public.admin_start_new_game(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room_id and m.user_id = auth.uid() and m.role = 'admin'
  ) then
    raise exception 'Требуются права администратора';
  end if;

  if not exists (select 1 from public.rooms where id = p_room_id and status = 'ended') then
    raise exception 'Сначала заверши текущую партию';
  end if;

  delete from public.transactions where room_id = p_room_id;
  update public.properties set owner_player_id = null where room_id = p_room_id;
  update public.players p
    set balance = r.starting_balance
    from public.rooms r
    where p.room_id = p_room_id and r.id = p_room_id;
  update public.rooms set status = 'active' where id = p_room_id;
end;
$$;

create or replace function public.leave_game_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_player_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Сначала войди в аккаунт';
  end if;

  if exists (
    select 1 from public.room_members m
    where m.room_id = p_room_id and m.user_id = auth.uid() and m.role = 'admin'
  ) then
    raise exception 'Администратор не может выйти из комнаты этой кнопкой';
  end if;

  select player_id into v_player_id
  from public.room_members
  where room_id = p_room_id and user_id = auth.uid();

  if not found then
    raise exception 'Ты уже не состоишь в этой комнате';
  end if;

  update public.properties set owner_player_id = null
  where room_id = p_room_id and owner_player_id = v_player_id;

  delete from public.room_members where room_id = p_room_id and user_id = auth.uid();
  delete from public.players where room_id = p_room_id and user_id = auth.uid();
end;
$$;

grant execute on function public.admin_end_game(uuid) to authenticated;
grant execute on function public.admin_start_new_game(uuid) to authenticated;
grant execute on function public.leave_game_room(uuid) to authenticated;

-- Синхронизация статуса комнаты и состава участников между устройствами.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_members'
  ) then
    alter publication supabase_realtime add table public.room_members;
  end if;
end $$;

-- Настройки администратора: цены объектов и стартовый капитал.
create or replace function public.admin_update_property_prices(
  p_room_id uuid, p_cell_id integer, p_price integer, p_rent integer
) returns void language plpgsql security definer set search_path=public,auth as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m where m.room_id=p_room_id and m.user_id=auth.uid() and m.role='admin'
  ) then raise exception 'Требуются права администратора'; end if;
  if p_price is null or p_rent is null or p_price < 0 or p_rent < 0 or p_price > 100000000 or p_rent > 100000000 then
    raise exception 'Цена и аренда должны быть от 0 до 100 000 000';
  end if;
  update public.properties set price=p_price, rent=p_rent where room_id=p_room_id and cell_id=p_cell_id;
  if not found then raise exception 'Объект не найден'; end if;
  insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
  values(p_room_id,null,auth.uid(),'settings',0,'Администратор изменил цену/аренду объекта №'||p_cell_id||': '||p_price||' ₽ / '||p_rent||' ₽');
end; $$;

create or replace function public.admin_set_starting_balance(p_room_id uuid, p_amount integer)
returns void language plpgsql security definer set search_path=public,auth as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m where m.room_id=p_room_id and m.user_id=auth.uid() and m.role='admin'
  ) then raise exception 'Требуются права администратора'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 100000000 then raise exception 'Сумма должна быть от 0 до 100 000 000'; end if;
  update public.rooms set starting_balance=p_amount where id=p_room_id;
  if not found then raise exception 'Комната не найдена'; end if;
  insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
  values(p_room_id,null,auth.uid(),'settings',0,'Изменён стартовый капитал: '||p_amount||' ₽');
end; $$;

-- Админские массовые события. Выполняются атомарно: либо все игроки, либо никто.
create or replace function public.admin_fun_event(p_room_id uuid, p_kind text, p_amount integer)
returns void language plpgsql security definer set search_path=public,auth as $$
declare v_player public.players%rowtype; v_delta integer; v_desc text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m where m.room_id=p_room_id and m.user_id=auth.uid() and m.role='admin'
  ) then raise exception 'Требуются права администратора'; end if;
  if not exists(select 1 from public.rooms where id=p_room_id and status='active') then raise exception 'События доступны только во время активной партии'; end if;
  if p_kind not in ('gift','tax','double') then raise exception 'Неизвестное событие'; end if;
  if p_kind <> 'double' and (p_amount is null or p_amount <= 0 or p_amount > 100000000) then raise exception 'Сумма должна быть от 1 до 100 000 000'; end if;
  if p_kind='tax' and exists(select 1 from public.players where room_id=p_room_id and balance < p_amount) then
    raise exception 'У одного или нескольких игроков недостаточно денег для налога. Изменений не внесено.';
  end if;
  for v_player in select * from public.players where room_id=p_room_id for update loop
    if p_kind='gift' then v_delta:=p_amount; v_desc:='🎁 Подарок от банка';
    elsif p_kind='tax' then v_delta:=-p_amount; v_desc:='🧾 Общий налог';
    else v_delta:=v_player.balance; v_desc:='✨ Удвоение капитала'; end if;
    update public.players set balance=balance+v_delta where id=v_player.id;
    insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
    values(p_room_id,v_player.id,auth.uid(),'event',v_delta,v_desc);
  end loop;
end; $$;

grant execute on function public.admin_update_property_prices(uuid,integer,integer,integer) to authenticated;
grant execute on function public.admin_set_starting_balance(uuid,integer) to authenticated;
grant execute on function public.admin_fun_event(uuid,text,integer) to authenticated;
