"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { board } from "@/lib/board";

type Room = {id:string;name:string;code:string;status:string;starting_balance:number};
type Player = {id:string;display_name:string;balance:number;role:string};
type Property = {cell_id:number;owner_player_id:string|null;price:number;rent:number};
type Tx = {id:string;description:string;amount:number;created_at:string;player_id:string|null};

export default function Home() {
  const [configured,setConfigured]=useState(true);
  const [session,setSession]=useState<any>(null);
  const [email,setEmail]=useState(""); const [password,setPassword]=useState("");
  const [roomCode,setRoomCode]=useState(""); const [roomName,setRoomName]=useState("Новая семейная игра");
  const [room,setRoom]=useState<Room|null>(null); const [player,setPlayer]=useState<Player|null>(null);
  const [players,setPlayers]=useState<Player[]>([]); const [properties,setProperties]=useState<Property[]>([]);
  const [transactions,setTransactions]=useState<Tx[]>([]);
  const [myName,setMyName]=useState(""); const [tab,setTab]=useState("home");
  const [notice,setNotice]=useState(""); const [error,setError]=useState("");
  const [opPlayer,setOpPlayer]=useState(""); const [opAmount,setOpAmount]=useState("100"); const [opReason,setOpReason]=useState("");
  const [cellId,setCellId]=useState("1"); const [ownerId,setOwnerId]=useState("");
  const [busy,setBusy]=useState(false);

  async function refresh() {
    if(!supabase || !session) return;
    const {data:membership}=await supabase.from("room_members").select("room_id,role,display_name,player_id").eq("user_id",session.user.id).limit(1).maybeSingle();
    if(!membership) return;
    const {data:r}=await supabase.from("rooms").select("*").eq("id",membership.room_id).single();
    if(!r) return; setRoom(r as Room);
    const {data:ps}=await supabase.from("players").select("*").eq("room_id",r.id).order("created_at");
    setPlayers((ps||[]) as Player[]);
    const me=(ps||[]).find((p:any)=>p.id===membership.player_id) as Player|undefined;
    setPlayer(me||null);
    const {data:pr}=await supabase.from("properties").select("*").eq("room_id",r.id).order("cell_id");
    setProperties((pr||[]) as Property[]);
    const {data:tx}=await supabase.from("transactions").select("*").eq("room_id",r.id).order("created_at",{ascending:false}).limit(100);
    setTransactions((tx||[]) as Tx[]);
  }
  useEffect(()=>{setConfigured(!!supabase);},[]);
  useEffect(()=>{if(!supabase)return;supabase.auth.getSession().then(({data})=>setSession(data.session));const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>subscription.unsubscribe();},[]);
  useEffect(()=>{if(session)refresh();},[session]);
  useEffect(()=>{if(!supabase||!room)return;const channel=supabase.channel("room-"+room.id).on("postgres_changes",{event:"*",schema:"public",table:"players",filter:"room_id=eq."+room.id},()=>refresh()).on("postgres_changes",{event:"*",schema:"public",table:"properties",filter:"room_id=eq."+room.id},()=>refresh()).on("postgres_changes",{event:"*",schema:"public",table:"transactions",filter:"room_id=eq."+room.id},()=>refresh()).subscribe();return () => { if (supabase) supabase.removeChannel(channel) };},[room?.id]);
  async function run(fn:()=>Promise<any>){setBusy(true);setError("");setNotice("");try{const result=await fn();if(result?.error)throw result.error;setNotice("Готово");await refresh();}catch(e:any){setError(e?.message||"Не удалось выполнить действие");}finally{setBusy(false)}}
  async function signIn(){if(!supabase)return;await run(async()=>{const {error}=await supabase!.auth.signInWithPassword({email,password});if(error)throw error;});}
  async function signUp(){if(!supabase)return;await run(async()=>{const {error}=await supabase!.auth.signUp({email,password});if(error)throw error;setNotice("Аккаунт создан. Если включено подтверждение почты, открой письмо и подтверди адрес.");});}
  async function createRoom(){if(!supabase||!session)return;await run(async()=>{const {data,error}=await supabase!.rpc("create_game_room",{p_name:roomName});if(error)throw error;setNotice("Комната создана. Код: "+data);await refresh();});}
  async function joinRoom(){if(!supabase||!session)return;await run(async()=>{const {error}=await supabase!.rpc("join_game_room",{p_code:roomCode.trim().toUpperCase(),p_display_name:myName.trim()});if(error)throw error;await refresh();});}
  async function operation(kind:string){if(!supabase||!room)return;await run(async()=>{const {error}=await supabase!.rpc("admin_money_operation",{p_room_id:room.id,p_player_id:opPlayer,p_kind:kind,p_amount:Number(opAmount),p_description:opReason||({credit:"Начисление",debit:"Списание",transfer:"Перевод"} as any)[kind]});if(error)throw error;});}
  async function setOwner(){if(!supabase||!room)return;await run(async()=>{const {error}=await supabase!.rpc("admin_set_property_owner",{p_room_id:room.id,p_cell_id:Number(cellId),p_owner_player_id:ownerId||null});if(error)throw error;});}
  if(!configured)return <><header className="top"><h1>❄ Эльфа город</h1><p>Семейная игра</p></header><main className="wrap"><div className="error">Сначала подключи базу данных Supabase. Открой файл README.md из архива и выполни шаги настройки.</div></main></>;
  if(!session)return <><header className="top"><h1>❄ Эльфа город</h1><p>Общий банк вашей семейной игры</p></header><main className="wrap"><section className="card"><h2>Вход в приложение</h2><p className="muted">Создай личный аккаунт. Администраторские права выдаются отдельно в базе данных.</p><label>Email<input className="field" type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><label>Пароль<input className="field" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Не менее 8 символов"/></label><button className="btn" disabled={busy} onClick={signIn}>Войти</button><button className="btn light" disabled={busy} onClick={signUp}>Создать аккаунт</button></section>{notice&&<p className="ok">{notice}</p>}{error&&<p className="error">{error}</p>}<p className="muted small">Для реальной игры сначала администратор должен создать комнату и настроить роли согласно инструкции.</p></main></>;
  const isAdmin=players.some(p=>p.id===player?.id&&p.role==="admin") || false;
  return <><header className="top"><h1>❄ Эльфа город</h1><p>{room?`Комната ${room.code} · ${room.status==="active"?"Игра идёт":"Партия на паузе"}`:"Войди в комнату, чтобы начать"}</p></header><main className="wrap">
    {!room&&<><section className="card"><h2>Создать комнату</h2><input className="field" value={roomName} onChange={e=>setRoomName(e.target.value)} placeholder="Название игры"/><button className="btn dark" onClick={createRoom} disabled={busy}>Создать комнату (только администратор)</button></section><section className="card"><h2>Войти по коду</h2><input className="field" value={myName} onChange={e=>setMyName(e.target.value)} placeholder="Твоё имя в игре"/><input className="field" value={roomCode} onChange={e=>setRoomCode(e.target.value)} placeholder="Например ELFA-4821"/><button className="btn" onClick={joinRoom} disabled={busy}>Подключиться</button></section></>}
    {room&&<><section className="balance"><small>КОШЕЛЁК · {player?.display_name||session.user.email}</small><div className="amount">{(player?.balance??0).toLocaleString("ru-RU")} ₽</div><small>Игровые рубли · Код комнаты: {room.code}</small></section><div className="nav">{[["home","🏦 Банк"],["props","🏠 Владения"],["catalog","🗺 Каталог"],["history","📜 История"],...(isAdmin?[["admin","⚙ Админ"]]:[])].map(([id,label])=><button key={id} className={tab===id?"active":""} onClick={()=>setTab(id)}>{label}</button>)}</div>
    {tab==="home"&&<><div className="grid"><div className="tile"><span className="muted">Игроков</span><b>{players.length}</b></div><div className="tile"><span className="muted">Мои владения</span><b>{properties.filter(p=>p.owner_player_id===player?.id).length}</b></div></div><section className="card"><h2>Последние операции</h2>{transactions.filter(t=>t.player_id===player?.id).slice(0,5).map(t=><div className="property" key={t.id}><b>{t.description}</b><div className="muted">{new Date(t.created_at).toLocaleString("ru-RU")}</div><b>{t.amount.toLocaleString("ru-RU")} ₽</b></div>)}{!transactions.length&&<p className="muted">Операций пока нет.</p>}</section></>}
    {tab==="props"&&<section className="card"><h2>Мои владения</h2>{board.filter(c=>properties.some(p=>p.cell_id===c.id&&p.owner_player_id===player?.id)).map(c=>{const p=properties.find(p=>p.cell_id===c.id)!;return <div className="property" key={c.id}><b>{c.emoji} №{c.id} {c.name}</b><p className="muted">Покупка: {p.price} ₽ · аренда: {p.rent} ₽</p><p>{c.description}</p></div>})}</section>}
    {tab==="catalog"&&<section className="card"><h2>Каталог города</h2>{board.map(c=>{const p=properties.find(p=>p.cell_id===c.id);const owner=players.find(pl=>pl.id===p?.owner_player_id);return <div className="property" key={c.id}><div className="row"><b>{c.emoji} №{c.id} {c.name}</b><span className="tag">{owner?owner.display_name:"Свободно"}</span></div><p className="muted">{c.price===null?"Особая клетка":"Цена "+(p?.price??c.price)+" ₽"} · аренда {(p?.rent??c.rent)} ₽</p><p>{c.description}</p></div>})}</section>}
    {tab==="history"&&<section className="card"><h2>Журнал операций</h2>{transactions.map(t=><div className="property" key={t.id}><b>{t.description}</b><div className="muted">{new Date(t.created_at).toLocaleString("ru-RU")}</div><div>{t.amount.toLocaleString("ru-RU")} ₽</div></div>)}</section>}
    {tab==="admin"&&isAdmin&&<><section className="card"><h2>Денежная операция</h2><label>Игрок<select className="field" value={opPlayer} onChange={e=>setOpPlayer(e.target.value)}><option value="">Выбери игрока</option>{players.map(p=><option key={p.id} value={p.id}>{p.display_name} · {p.balance} ₽</option>)}</select></label><label>Сумма<input className="field" type="number" min="1" value={opAmount} onChange={e=>setOpAmount(e.target.value)}/></label><label>Причина<input className="field" value={opReason} onChange={e=>setOpReason(e.target.value)} placeholder="Бонус, аренда, штраф…"/></label><div className="split"><button className="btn" disabled={!opPlayer||busy} onClick={()=>operation("credit")}>Начислить</button><button className="btn dark" disabled={!opPlayer||busy} onClick={()=>operation("debit")}>Списать</button></div></section><section className="card"><h2>Управление владениями</h2><label>Объект<select className="field" value={cellId} onChange={e=>setCellId(e.target.value)}>{board.filter(c=>c.kind==="property").map(c=><option key={c.id} value={c.id}>№{c.id} — {c.name}</option>)}</select></label><label>Владелец<select className="field" value={ownerId} onChange={e=>setOwnerId(e.target.value)}><option value="">Банк / свободно</option>{players.map(p=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label><button className="btn dark" onClick={setOwner} disabled={busy}>Сохранить владельца</button></section></>}
    <section className="card"><div className="row"><span className="muted">{session.user.email}</span><button className="btn light" style={{width:"auto",margin:0}} onClick={()=>supabase?.auth.signOut()}>Выйти</button></div><button className="btn light" onClick={refresh}>Обновить данные</button></section></>}
    {notice&&<p className="ok">{notice}</p>}{error&&<p className="error">{error}</p>}
    <p className="muted small">Приложение использует общую базу данных. Не вводи реальные банковские данные — валюта здесь игровая.</p>
  </main></>;
}
