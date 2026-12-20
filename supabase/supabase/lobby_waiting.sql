-- Комната ожидания + бонусы мини-игры.
-- Выполнить один раз в Supabase SQL Editor после schema.sql и admin_plus.sql.

-- 1) Статус waiting + pending_bonus у игроков
alter table public.rooms drop constraint if exists rooms_status_check;
alter table public.rooms
  add constraint rooms_status_check
  check (status in ('waiting','active','paused','ended'));

alter table public.players
  add column if not exists pending_bonus integer not null default 0
  check (pending_bonus >= 0 and pending_bonus <= 500);

-- 2) Создание комнаты сразу в режиме ожидания, баланс 0
create or replace function public.create_game_room(p_name text)
returns text language plpgsql security definer set search_path=public,auth
as $$
declare v_code text; v_room uuid; v_player uuid; v_cell record;
begin
  if auth.uid() is null then raise exception 'Сначала войдите в аккаунт'; end if;
  if not exists(select 1 from public.app_admins a where a.user_id=auth.uid()) then
    raise exception 'Создавать комнаты могут только назначенные администраторы';
  end if;
  v_code := 'ELFA-' || upper(substr(encode(gen_random_bytes(4),'hex'),1,4));
  while exists(select 1 from public.rooms where code=v_code) loop
    v_code := 'ELFA-' || upper(substr(encode(gen_random_bytes(4),'hex'),1,4));
  end loop;
  insert into public.rooms(name,code,status,created_by)
  values(coalesce(nullif(trim(p_name),''),'Эльфа город'),v_code,'waiting',auth.uid())
  returning id into v_room;
  insert into public.players(room_id,user_id,display_name,role,balance,pending_bonus)
  values(v_room,auth.uid(),'Администратор','admin',0,0)
  returning id into v_player;
  insert into public.room_members(room_id,user_id,player_id,role,display_name)
  values(v_room,auth.uid(),v_player,'admin','Администратор');
  for v_cell in select * from (values
    (1,'Пекарня «Золотая Корочка»',350,50),(3,'Магазин игрушек «Весёлый Бобр»',350,50),(4,'Парк',850,0),
    (5,'Дом эльфов',400,60),(7,'Дом эльфов',400,60),(8,'Дом Деда Мороза',1500,200),
    (10,'Дом эльфов',400,60),(11,'Дом эльфов',400,60),(13,'Кинотеатр «КосмоФильм»',600,100),
    (14,'Северный вокзал',700,100),(16,'Электростанция «ЭнергоПлюс»',1000,150),
    (17,'Водоканал «Чистая Капля»',1000,150),(18,'Отель «Гранд Сити»',1000,200),
    (20,'Рынок',700,100),(21,'Дом эльфов',400,60),(22,'Пиццерия «Три Сыра»',600,100),
    (23,'Книжный магазин «Чернильница»',400,60)
  ) as x(id,n,p,r) loop
    insert into public.properties(room_id,cell_id,name,price,rent)
    values(v_room,v_cell.id,v_cell.n,v_cell.p,v_cell.r);
  end loop;
  return v_code;
end $$;

-- 3) Вход в комнату: в ожидании баланс 0, иначе стартовый
create or replace function public.join_game_room(p_code text,p_display_name text)
returns void language plpgsql security definer set search_path=public,auth
as $$
declare v_room public.rooms%rowtype; v_player uuid; v_name text; v_role text; v_bal integer;
begin
  if auth.uid() is null then raise exception 'Сначала войдите в аккаунт'; end if;
  select * into v_room from public.rooms where code=upper(trim(p_code));
  if v_room.id is null then raise exception 'Комната с таким кодом не найдена'; end if;
  if v_room.status = 'ended' then raise exception 'Эта партия уже завершена. Дождись новой от администратора'; end if;
  if exists(select 1 from public.room_members where room_id=v_room.id and user_id=auth.uid()) then
    raise exception 'Этот аккаунт уже состоит в комнате';
  end if;
  v_name:=left(coalesce(nullif(trim(p_display_name),''),'Игрок'),40);
  v_role:=case when exists(select 1 from public.app_admins a where a.user_id=auth.uid()) then 'admin' else 'player' end;
  v_bal:=case when v_room.status='waiting' then 0 else v_room.starting_balance end;
  insert into public.players(room_id,user_id,display_name,balance,role,pending_bonus)
  values(v_room.id,auth.uid(),v_name,v_bal,v_role,0)
  returning id into v_player;
  insert into public.room_members(room_id,user_id,player_id,role,display_name)
  values(v_room.id,auth.uid(),v_player,v_role,v_name);
end $$;

-- 4) Забрать бонус из мини-игры в лобби (макс. 100 ₽ суммарно)
create or replace function public.claim_lobby_bonus(p_room_id uuid, p_amount integer)
returns integer language plpgsql security definer set search_path=public,auth
as $$
declare v_player public.players%rowtype; v_add integer; v_new integer;
begin
  if auth.uid() is null then raise exception 'Сначала войди в аккаунт'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 30 then
    raise exception 'За один раз можно забрать от 1 до 30 ₽';
  end if;
  if not exists(select 1 from public.rooms where id=p_room_id and status='waiting') then
    raise exception 'Бонусы мини-игры доступны только в комнате ожидания';
  end if;
  select * into v_player from public.players
  where room_id=p_room_id and user_id=auth.uid() for update;
  if v_player.id is null then raise exception 'Ты не состоишь в этой комнате'; end if;
  if v_player.pending_bonus >= 100 then
    raise exception 'Лимит бонуса из мини-игры уже достигнут (100 ₽)';
  end if;
  v_add := least(p_amount, 100 - v_player.pending_bonus);
  v_new := v_player.pending_bonus + v_add;
  update public.players set pending_bonus = v_new where id = v_player.id;
  return v_new;
end $$;

-- 5) Админ запускает игру: waiting → active, балансы = стартовый + pending_bonus
create or replace function public.admin_start_game(p_room_id uuid)
returns void language plpgsql security definer set search_path=public,auth
as $$
declare v_room public.rooms%rowtype; v_player public.players%rowtype; v_final integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room_id and m.user_id = auth.uid() and m.role = 'admin'
  ) then raise exception 'Требуются права администратора'; end if;

  select * into v_room from public.rooms where id = p_room_id for update;
  if v_room.id is null then raise exception 'Комната не найдена'; end if;
  if v_room.status <> 'waiting' then
    raise exception 'Игру можно запустить только из комнаты ожидания';
  end if;

  for v_player in select * from public.players where room_id = p_room_id for update loop
    v_final := v_room.starting_balance + coalesce(v_player.pending_bonus, 0);
    update public.players
      set balance = v_final, pending_bonus = 0
      where id = v_player.id;
    if coalesce(v_player.pending_bonus, 0) > 0 then
      insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
      values(p_room_id,v_player.id,auth.uid(),'lobby_bonus',v_player.pending_bonus,
             '🎁 Бонус из комнаты ожидания (+'||v_player.pending_bonus||' ₽)');
    end if;
    insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
    values(p_room_id,v_player.id,auth.uid(),'start',v_room.starting_balance,
           'Стартовый капитал '||v_room.starting_balance||' ₽');
  end loop;

  update public.rooms set status = 'active' where id = p_room_id;
end $$;

-- 6) Новая партия после ended снова уходит в waiting
create or replace function public.admin_start_new_game(p_room_id uuid)
returns void language plpgsql security definer set search_path=public,auth
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room_id and m.user_id = auth.uid() and m.role = 'admin'
  ) then raise exception 'Требуются права администратора'; end if;

  if not exists (select 1 from public.rooms where id = p_room_id and status = 'ended') then
    raise exception 'Сначала заверши текущую партию';
  end if;

  delete from public.transactions where room_id = p_room_id;
  update public.properties set owner_player_id = null where room_id = p_room_id;
  update public.players
    set balance = 0, pending_bonus = 0
    where room_id = p_room_id;
  update public.rooms set status = 'waiting' where id = p_room_id;
end $$;

grant execute on function public.claim_lobby_bonus(uuid, integer) to authenticated;
grant execute on function public.admin_start_game(uuid) to authenticated;
grant execute on function public.admin_start_new_game(uuid) to authenticated;
grant execute on function public.create_game_room(text) to authenticated;
grant execute on function public.join_game_room(text, text) to authenticated;
