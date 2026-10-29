-- Эльфа город: начальная схема Supabase.
-- Выполнять в Supabase SQL Editor. Перед семейной игрой обязательно пройти README и проверку прав.
create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  status text not null default 'active' check (status in ('active','paused','ended')),
  starting_balance integer not null default 3000 check (starting_balance >= 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  display_name text not null,
  balance integer not null default 3000,
  role text not null default 'player' check (role in ('player','admin')),
  created_at timestamptz not null default now(),
  unique(room_id,user_id)
);
create table if not exists public.room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  player_id uuid references public.players(id) on delete set null,
  role text not null default 'player' check (role in ('player','admin')),
  display_name text not null,
  created_at timestamptz not null default now(),
  unique(room_id,user_id)
);
create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  cell_id integer not null check (cell_id between 1 and 25),
  name text not null,
  price integer not null default 0 check (price >= 0),
  rent integer not null default 0 check (rent >= 0),
  owner_player_id uuid references public.players(id) on delete set null,
  unique(room_id,cell_id)
);
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  player_id uuid references public.players(id) on delete set null,
  actor_user_id uuid not null references auth.users(id),
  kind text not null,
  amount integer not null default 0,
  description text not null,
  created_at timestamptz not null default now()
);

alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.room_members enable row level security;
alter table public.properties enable row level security;
alter table public.transactions enable row level security;

-- Membership-scoped reads; no direct client writes are granted by these policies.
create policy "room members can read rooms" on public.rooms for select to authenticated
using (exists(select 1 from public.room_members m where m.room_id=rooms.id and m.user_id=auth.uid()));
create policy "room members can read players" on public.players for select to authenticated
using (exists(select 1 from public.room_members m where m.room_id=players.room_id and m.user_id=auth.uid()));
create policy "users can read own memberships" on public.room_members for select to authenticated
using (user_id=auth.uid());
create policy "room members can read properties" on public.properties for select to authenticated
using (exists(select 1 from public.room_members m where m.room_id=properties.room_id and m.user_id=auth.uid()));
create policy "room members can read transactions" on public.transactions for select to authenticated
using (exists(select 1 from public.room_members m where m.room_id=transactions.room_id and m.user_id=auth.uid()));

-- Base objects and RPCs. Security-sensitive actions happen in server-side SQL, not in browser JS.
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
 insert into public.rooms(name,code,created_by) values(coalesce(nullif(trim(p_name),''),'Эльфа город'),v_code,auth.uid()) returning id into v_room;
 insert into public.players(room_id,user_id,display_name,role,balance) values(v_room,auth.uid(),'Администратор','admin',3000) returning id into v_player;
 insert into public.room_members(room_id,user_id,player_id,role,display_name) values(v_room,auth.uid(),v_player,'admin','Администратор');
 for v_cell in select * from (values
 (1,'Пекарня «Золотая Корочка»',350,50),(3,'Магазин игрушек «Весёлый Бобр»',350,50),(4,'Парк',850,0),(5,'Дом эльфов',400,60),(7,'Дом эльфов',400,60),(8,'Дом Деда Мороза',1500,200),(10,'Дом эльфов',400,60),(11,'Дом эльфов',400,60),(13,'Кинотеатр «КосмоФильм»',600,100),(14,'Северный вокзал',700,100),(16,'Электростанция «ЭнергоПлюс»',1000,150),(17,'Водоканал «Чистая Капля»',1000,150),(18,'Отель «Гранд Сити»',1000,200),(20,'Рынок',700,100),(21,'Дом эльфов',400,60),(22,'Пиццерия «Три Сыра»',600,100),(23,'Книжный магазин «Чернильница»',400,60)
 ) as x(id,n,p,r) loop
   insert into public.properties(room_id,cell_id,name,price,rent) values(v_room,v_cell.id,v_cell.n,v_cell.p,v_cell.r);
 end loop;
 return v_code;
end $$;

create or replace function public.join_game_room(p_code text,p_display_name text)
returns void language plpgsql security definer set search_path=public,auth
as $$
declare v_room public.rooms%rowtype; v_player uuid; v_name text; v_role text;
begin
 if auth.uid() is null then raise exception 'Сначала войдите в аккаунт'; end if;
 select * into v_room from public.rooms where code=upper(trim(p_code));
 if v_room.id is null then raise exception 'Комната с таким кодом не найдена'; end if;
 if exists(select 1 from public.room_members where room_id=v_room.id and user_id=auth.uid()) then
   raise exception 'Этот аккаунт уже состоит в комнате';
 end if;
 v_name:=left(coalesce(nullif(trim(p_display_name),''),'Игрок'),40);
 v_role:=case when exists(select 1 from public.app_admins a where a.user_id=auth.uid()) then 'admin' else 'player' end;
 insert into public.players(room_id,user_id,display_name,balance,role) values(v_room.id,auth.uid(),v_name,v_room.starting_balance,v_role) returning id into v_player;
 insert into public.room_members(room_id,user_id,player_id,role,display_name) values(v_room.id,auth.uid(),v_player,v_role,v_name);
end $$;

create or replace function public.admin_money_operation(p_room_id uuid,p_player_id uuid,p_kind text,p_amount integer,p_description text)
returns void language plpgsql security definer set search_path=public,auth
as $$
declare v_player public.players%rowtype; v_desc text;
begin
 if auth.uid() is null or not exists(select 1 from public.room_members m where m.room_id=p_room_id and m.user_id=auth.uid() and m.role='admin') then raise exception 'Требуются права администратора'; end if;
 if p_amount is null or p_amount<=0 then raise exception 'Сумма должна быть больше нуля'; end if;
 if p_kind not in ('credit','debit') then raise exception 'Недопустимый тип операции'; end if;
 select * into v_player from public.players where id=p_player_id and room_id=p_room_id for update;
 if v_player.id is null then raise exception 'Игрок не найден в этой комнате'; end if;
 if p_kind='debit' and v_player.balance<p_amount then raise exception 'Недостаточно денег'; end if;
 update public.players set balance=balance + case when p_kind='credit' then p_amount else -p_amount end where id=p_player_id;
 v_desc:=coalesce(nullif(trim(p_description),''),case when p_kind='credit' then 'Начисление' else 'Списание' end);
 insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description) values(p_room_id,p_player_id,auth.uid(),p_kind,case when p_kind='credit' then p_amount else -p_amount end,v_desc);
end $$;

create or replace function public.admin_set_property_owner(p_room_id uuid,p_cell_id integer,p_owner_player_id uuid)
returns void language plpgsql security definer set search_path=public,auth
as $$
begin
 if auth.uid() is null or not exists(select 1 from public.room_members m where m.room_id=p_room_id and m.user_id=auth.uid() and m.role='admin') then raise exception 'Требуются права администратора'; end if;
 if p_cell_id not between 1 and 25 then raise exception 'Неверный номер клетки'; end if;
 if p_owner_player_id is not null and not exists(select 1 from public.players where id=p_owner_player_id and room_id=p_room_id) then raise exception 'Владелец не состоит в этой комнате'; end if;
 update public.properties set owner_player_id=p_owner_player_id where room_id=p_room_id and cell_id=p_cell_id;
 if not found then raise exception 'Объект не найден'; end if;
 insert into public.transactions(room_id,player_id,actor_user_id,kind,amount,description)
 values(p_room_id,p_owner_player_id,auth.uid(),'property',0,'Изменён владелец объекта №'||p_cell_id);
end $$;

-- Admin allowlist. Add the two admin account UUIDs after registering them.
create table if not exists public.app_admins(user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.app_admins enable row level security;
create policy "users can see own admin flag" on public.app_admins for select to authenticated using (user_id=auth.uid());

grant execute on function public.create_game_room(text) to authenticated;
grant execute on function public.join_game_room(text,text) to authenticated;
grant execute on function public.admin_money_operation(uuid,uuid,text,integer,text) to authenticated;
grant execute on function public.admin_set_property_owner(uuid,integer,uuid) to authenticated;

-- Enable Realtime in Supabase dashboard for players, properties, and transactions.
