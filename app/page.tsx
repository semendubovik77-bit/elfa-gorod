"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import { board } from "@/lib/board";

type Room = {id:string;name:string;code:string;status:string;starting_balance:number};
type Player = {id:string;display_name:string;balance:number;role:string;pending_bonus?:number;is_active?:boolean};
type Property = {cell_id:number;owner_player_id:string|null;price:number;rent:number};
type Tx = {id:string;description:string;amount:number;created_at:string;player_id:string|null};

type Gift = { id:number; x:number; y:number; emoji:string; speed:number; value:number };

const GIFT_EMOJIS = ["🎁","🎄","⭐","❄️","🔔","🎅","🦌","🍪"];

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
  const [priceValue,setPriceValue]=useState("350"); const [rentValue,setRentValue]=useState("50");
  const [startingBalanceValue,setStartingBalanceValue]=useState("3000"); const [massAmount,setMassAmount]=useState("100");
  const [busy,setBusy]=useState(false);

  // Lobby mini-game
  const [gifts,setGifts]=useState<Gift[]>([]);
  const [localBonus,setLocalBonus]=useState(0);
  const [gameRunning,setGameRunning]=useState(false);
  const [catchFx,setCatchFx]=useState<{id:number;x:number;y:number;text:string}[]>([]);
  const giftIdRef = useRef(0);
  const fxIdRef = useRef(0);
  const areaRef = useRef<HTMLDivElement>(null);

  async function refresh() {
    if(!supabase || !session) return;
    const {data:membership}=await supabase.from("room_members").select("room_id,role,display_name,player_id").eq("user_id",session.user.id).limit(1).maybeSingle();
    if(!membership) { setRoom(null); setPlayer(null); setPlayers([]); setProperties([]); setTransactions([]); setTab("home"); return; }
    const {data:r}=await supabase.from("rooms").select("*").eq("id",membership.room_id).single();
    if(!r) { setRoom(null); setPlayer(null); setPlayers([]); setProperties([]); setTransactions([]); return; }
    setRoom(r as Room);
    const {data:ps}=await supabase.from("players").select("*").eq("room_id",r.id).order("created_at");
    setPlayers((ps||[]) as Player[]);
    const me=((ps||[]) as Player[]).find((p:any)=>p.id===membership.player_id);
    setPlayer(me||null);
    if (me?.pending_bonus != null) setLocalBonus(me.pending_bonus);
    const {data:pr}=await supabase.from("properties").select("*").eq("room_id",r.id).order("cell_id");
    setProperties((pr||[]) as Property[]);
    const {data:tx}=await supabase.from("transactions").select("*").eq("room_id",r.id).order("created_at",{ascending:false}).limit(100);
    setTransactions((tx||[]) as Tx[]);
  }

  useEffect(()=>{setConfigured(!!supabase);},[]);
  useEffect(()=>{if(!supabase)return;supabase.auth.getSession().then(({data})=>setSession(data.session));const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>subscription.unsubscribe();},[]);
  useEffect(()=>{if(session)refresh();},[session]);
  useEffect(()=>{
    const p=properties.find(x=>x.cell_id===Number(cellId));
    if(p){setPriceValue(String(p.price));setRentValue(String(p.rent));}
    if(room)setStartingBalanceValue(String(room.starting_balance??3000));
  },[properties,room?.starting_balance,cellId]);
  useEffect(()=>{
    if(!supabase||!room)return;
    const channel=supabase.channel("room-"+room.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"rooms",filter:"id=eq."+room.id},()=>refresh())
      .on("postgres_changes",{event:"*",schema:"public",table:"room_members",filter:"room_id=eq."+room.id},()=>refresh())
      .on("postgres_changes",{event:"*",schema:"public",table:"players",filter:"room_id=eq."+room.id},()=>refresh())
      .on("postgres_changes",{event:"*",schema:"public",table:"properties",filter:"room_id=eq."+room.id},()=>refresh())
      .on("postgres_changes",{event:"*",schema:"public",table:"transactions",filter:"room_id=eq."+room.id},()=>refresh())
      .subscribe();
    return () => { if (supabase) supabase.removeChannel(channel) };
  },[room?.id]);

  // Mini-game loop
  useEffect(()=>{
    if(!gameRunning || room?.status !== "waiting") return;
    const spawn = setInterval(()=>{
      setGifts(prev=>{
        if(prev.length >= 8) return prev;
        const id = ++giftIdRef.current;
        return [...prev, {
          id,
          x: 8 + Math.random()*84,
          y: -10,
          emoji: GIFT_EMOJIS[Math.floor(Math.random()*GIFT_EMOJIS.length)],
          speed: 0.35 + Math.random()*0.55,
          value: 5 + Math.floor(Math.random()*11) // 5–15
        }];
      });
    }, 700);
    const tick = setInterval(()=>{
      setGifts(prev => prev
        .map(g => ({...g, y: g.y + g.speed}))
        .filter(g => g.y < 110)
      );
    }, 40);
    return ()=>{ clearInterval(spawn); clearInterval(tick); };
  },[gameRunning, room?.status]);

  function translateAuthError(msg:string):string{
    const m=(msg||"").toLowerCase();
    if(m.includes("invalid login credentials")||m.includes("invalid credentials")) return "Неверный email или пароль";
    if(m.includes("email not confirmed")) return "Email не подтверждён. Открой письмо и подтверди адрес";
    if(m.includes("user already registered")||m.includes("already been registered")) return "Этот email уже зарегистрирован. Войди или используй другой";
    if(m.includes("password should be at least")||m.includes("password is known to be weak")||m.includes("signup requires a strong password")) return "Пароль слишком короткий или простой. Минимум 8 символов";
    if(m.includes("unable to validate email")||m.includes("invalid email")) return "Некорректный email. Проверь написание";
    if(m.includes("email rate limit")||m.includes("over_email_send_rate_limit")) return "Слишком много попыток. Подожди пару минут и попробуй снова";
    if(m.includes("rate limit")) return "Слишком много запросов. Подожди немного";
    if(m.includes("network")||m.includes("fetch")) return "Проблема с сетью. Проверь интернет и попробуй снова";
    if(m.includes("user not found")) return "Пользователь не найден";
    if(m.includes("same password")) return "Новый пароль должен отличаться от старого";
    return msg || "Не удалось выполнить действие";
  }

  async function run(fn:()=>Promise<any>, opts?:{skipNotice?:boolean}){
    setBusy(true);setError("");setNotice("");
    try{
      const result=await fn();
      if(result?.error)throw result.error;
      if(!opts?.skipNotice) setNotice("Готово");
      await refresh();
    }catch(e:any){
      setError(translateAuthError(e?.message||"Не удалось выполнить действие"));
    }finally{setBusy(false)}
  }

  async function signIn(){
    if(!supabase)return;
    if(!email.trim()||!password){setError("Введи email и пароль");return;}
    await run(async()=>{
      const {error}=await supabase!.auth.signInWithPassword({email:email.trim(),password});
      if(error)throw error;
    },{skipNotice:true});
  }
  async function signUp(){
    if(!supabase)return;
    if(!email.trim()||!password){setError("Введи email и пароль");return;}
    if(password.length<8){setError("Пароль должен быть не короче 8 символов");return;}
    await run(async()=>{
      const {error}=await supabase!.auth.signUp({email:email.trim(),password});
      if(error)throw error;
      setNotice("Аккаунт создан. Если включено подтверждение почты, открой письмо и подтверди адрес.");
    },{skipNotice:true});
  }
  async function createRoom(){if(!supabase||!session)return;await run(async()=>{const {data,error}=await supabase!.rpc("create_game_room",{p_name:roomName});if(error)throw error;setNotice("Комната создана. Код: "+data+" — сейчас режим ожидания");await refresh();});}
  async function joinRoom(){if(!supabase||!session)return;await run(async()=>{const {error}=await supabase!.rpc("join_game_room",{p_code:roomCode.trim().toUpperCase(),p_display_name:myName.trim()});if(error)throw error;await refresh();});}
  async function operation(kind:string){if(!supabase||!room)return;await run(async()=>{const {error}=await supabase!.rpc("admin_money_operation",{p_room_id:room.id,p_player_id:opPlayer,p_kind:kind,p_amount:Number(opAmount),p_description:opReason||({credit:"Начисление",debit:"Списание",transfer:"Перевод"} as any)[kind]});if(error)throw error;});}
  async function setOwner(){if(!supabase||!room)return;await run(async()=>{const {error}=await supabase!.rpc("admin_set_property_owner",{p_room_id:room.id,p_cell_id:Number(cellId),p_owner_player_id:ownerId||null});if(error)throw error;});}
  async function savePropertyPrices(){if(!supabase||!room)return;await run(async()=>{const price=Number(priceValue),rent=Number(rentValue);if(!Number.isInteger(price)||price<0||!Number.isInteger(rent)||rent<0)throw new Error("Цена и аренда должны быть целыми числами от 0 и выше");const {error}=await supabase!.rpc("admin_update_property_prices",{p_room_id:room!.id,p_cell_id:Number(cellId),p_price:price,p_rent:rent});if(error)throw error;setNotice("Цена и аренда сохранены");});}
  async function saveStartingBalance(){if(!supabase||!room)return;await run(async()=>{const amount=Number(startingBalanceValue);if(!Number.isInteger(amount)||amount<0||amount>100000000)throw new Error("Укажи сумму от 0 до 100 000 000");const {error}=await supabase!.rpc("admin_set_starting_balance",{p_room_id:room!.id,p_amount:amount});if(error)throw error;setNotice("Стартовый капитал сохранён. Он применится при старте игры.");});}
  async function massEvent(kind:"gift"|"tax"|"double"){if(!supabase||!room)return;const amount=Number(massAmount);if(!Number.isInteger(amount)||amount<=0) {setError("Сумма должна быть больше нуля");return;}const labels={gift:`Подарить каждому игроку ${amount} ₽?`,tax:`Взять с каждого игрока налог ${amount} ₽? У игроков может не хватить денег.`,double:`Удвоить текущие деньги всем игрокам?`};if(!window.confirm(labels[kind]))return;await run(async()=>{const {error}=await supabase!.rpc("admin_fun_event",{p_room_id:room!.id,p_kind:kind,p_amount:amount});if(error)throw error;setNotice(({gift:"Подарок выдан всем игрокам! 🎁",tax:"Налог применён. 🧾",double:"Капиталы всех игроков удвоены! ✨"} as const)[kind]);});}
  async function endGame(){if(!supabase||!room)return;if(!window.confirm("Завершить партию для всех игроков? Данные сохранятся до запуска новой партии."))return;await run(async()=>{const {error}=await supabase!.rpc("admin_end_game",{p_room_id:room!.id});if(error)throw error;setNotice("Партия завершена. Администратор может начать новую.");});}
  async function startNewGame(){if(!supabase||!room)return;if(!window.confirm("Начать новую партию? Балансы и владения сбросятся, история операций очистится. Все снова попадут в комнату ожидания."))return;await run(async()=>{const {error}=await supabase!.rpc("admin_start_new_game",{p_room_id:room!.id});if(error)throw error;setNotice("Новая партия: комната ожидания. Можно играть в мини-игру и ждать старта.");setGameRunning(false);setGifts([]);});}
  async function startGameFromLobby(){if(!supabase||!room)return;if(!window.confirm("Начать игру для всех? Каждому начислится стартовый капитал + бонусы из мини-игры."))return;await run(async()=>{const {error}=await supabase!.rpc("admin_start_game",{p_room_id:room!.id});if(error)throw error;setNotice("Игра началась! 🎄");setGameRunning(false);setGifts([]);});}
  async function leaveRoom(){
    if(!supabase||!room)return;
    const adminMsg="Выйти из комнаты? Баланс и владения сохранятся. Ты сможешь вернуться по коду или создать новую комнату.";
    const playerMsg="Выйти из комнаты? Баланс, бонусы и владения сохранятся — можно вернуться по тому же коду.";
    if(!window.confirm(isAdmin?adminMsg:playerMsg))return;
    await run(async()=>{
      const rpcName=isAdmin?"admin_leave_room":"leave_game_room";
      const {error}=await supabase!.rpc(rpcName,{p_room_id:room!.id});
      if(error)throw error;
      setRoom(null);setPlayer(null);setPlayers([]);setProperties([]);setTransactions([]);setTab("home");
      setNotice(isAdmin?"Ты вышел из комнаты. Прогресс сохранён — можно вернуться по коду или создать новую.":"Ты вышел из комнаты. Баланс и владения сохранены — зайди снова по тому же коду.");
      setGameRunning(false);setGifts([]);
    },{skipNotice:true});
  }

  const catchGift = useCallback(async (gift: Gift) => {
    if (!supabase || !room || room.status !== "waiting") return;
    setGifts(prev => prev.filter(g => g.id !== gift.id));
    const fxId = ++fxIdRef.current;
    setCatchFx(prev => [...prev, {id: fxId, x: gift.x, y: gift.y, text: `+${gift.value} ₽`}]);
    setTimeout(() => setCatchFx(prev => prev.filter(f => f.id !== fxId)), 900);

    if ((player?.pending_bonus ?? localBonus) >= 100) {
      setNotice("Лимит бонуса из мини-игры: 100 ₽");
      return;
    }
    try {
      const { data, error } = await supabase.rpc("claim_lobby_bonus", {
        p_room_id: room.id,
        p_amount: gift.value
      });
      if (error) throw error;
      setLocalBonus(typeof data === "number" ? data : (player?.pending_bonus ?? 0) + gift.value);
    } catch (e: any) {
      // silent for spam-clicks; show once
      if (e?.message) setError(e.message);
    }
  }, [supabase, room, player, localBonus]);

  if(!configured)return <><header className="top"><h1>❄ Эльфа город</h1><p>Семейная игра</p></header><main className="wrap"><div className="error">Сначала подключи базу данных Supabase. Открой файл README.md из архива и выполни шаги настройки.</div></main></>;
  if(!session)return <><header className="top"><h1>❄ Эльфа город</h1><p>Общий банк вашей семейной игры</p></header><main className="wrap"><section className="card"><h2>Вход в приложение</h2><p className="muted">Создай личный аккаунт. Администраторские права выдаются отдельно в базе данных.</p><label>Email<input className="field" type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><label>Пароль<input className="field" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Не менее 8 символов"/></label><button className="btn" disabled={busy} onClick={signIn}>Войти</button><button className="btn light" disabled={busy} onClick={signUp}>Создать аккаунт</button></section>{notice&&<p className="ok">{notice}</p>}{error&&<p className="error">{error}</p>}<p className="muted small">Для реальной игры сначала администратор должен создать комнату и настроить роли согласно инструкции.</p></main></>;

  const isAdmin=players.some(p=>p.id===player?.id&&p.role==="admin") || false;
  const activePlayers=players.filter(p=>p.is_active!==false);
  const pending = player?.pending_bonus ?? localBonus;
  const statusLabel = room
    ? (room.status==="waiting" ? "Комната ожидания"
      : room.status==="active" ? "Игра идёт"
      : room.status==="ended" ? "Партия завершена"
      : "Партия на паузе")
    : "Войди в комнату, чтобы начать";

  // ——— WAITING LOBBY ———
  if (room && room.status === "waiting") {
    return <>
      <header className="top">
        <h1>❄ Эльфа город</h1>
        <p>Комната {room.code} · {statusLabel}</p>
      </header>
      <main className="wrap">
        <section className="card lobby-banner">
          <h2>⏳ Комната ожидания</h2>
          <p>Игра ещё не началась. Администратор запустит партию, когда все соберутся.</p>
          <p className="muted">Пока можно поиграть в мини-игру и заработать небольшой бонус — он появится на балансе после старта.</p>
        </section>

        <section className="card">
          <h2>Кто уже здесь</h2>
          <div className="lobby-players">
            {activePlayers.map(p => (
              <div className="lobby-player" key={p.id}>
                <span className="lobby-avatar">{p.role==="admin"?"👑":"🧝"}</span>
                <div>
                  <b>{p.display_name}</b>
                  <div className="muted small">{p.role==="admin"?"Администратор":"Игрок"} · бонус: {p.pending_bonus ?? 0} ₽</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card lobby-game-card">
          <div className="row" style={{alignItems:"center",marginBottom:8}}>
            <h2 style={{margin:0}}>🎁 Лови подарки</h2>
            <span className="tag gold">+{pending} / 100 ₽</span>
          </div>
          <p className="muted" style={{marginTop:0}}>Нажимай на падающие подарки. Заработанные рубли появятся на балансе, когда админ начнёт игру.</p>

          {!gameRunning ? (
            <button className="btn" disabled={busy || pending >= 100} onClick={()=>{setGameRunning(true);setError("");}}>
              {pending >= 100 ? "Лимит бонуса достигнут" : "Начать мини-игру"}
            </button>
          ) : (
            <>
              <div className="gift-area" ref={areaRef}>
                {gifts.map(g => (
                  <button
                    key={g.id}
                    className="falling-gift"
                    style={{left:`${g.x}%`, top:`${g.y}%`}}
                    onClick={()=>catchGift(g)}
                    aria-label="Поймать подарок"
                  >
                    {g.emoji}
                  </button>
                ))}
                {catchFx.map(f => (
                  <span key={f.id} className="catch-fx" style={{left:`${f.x}%`, top:`${f.y}%`}}>{f.text}</span>
                ))}
                <div className="gift-area-hint">Тапай по подаркам 👆</div>
              </div>
              <button className="btn light" onClick={()=>{setGameRunning(false);setGifts([]);}}>Пауза</button>
            </>
          )}
        </section>

        {isAdmin && (
          <section className="card">
            <h2>Управление</h2>
            <p className="muted">Когда все игроки в комнате — запускай игру. Каждому начислится стартовый капитал ({room.starting_balance.toLocaleString("ru-RU")} ₽) + бонус из мини-игры.</p>
            <button className="btn" disabled={busy} onClick={startGameFromLobby}>🎄 Начать игру</button>
            <label>Стартовый капитал
              <input className="field" type="number" min="0" value={startingBalanceValue} onChange={e=>setStartingBalanceValue(e.target.value)}/>
            </label>
            <button className="btn light" disabled={busy} onClick={saveStartingBalance}>Сохранить стартовый капитал</button>
            <hr style={{border:"none",borderTop:"1px solid var(--line)",margin:"18px 0 12px"}}/>
            <p className="muted">Чтобы создать другую комнату — выйди из этой. Игроки останутся в текущей комнате.</p>
            <button className="btn dark" disabled={busy} onClick={leaveRoom}>Выйти из комнаты</button>
          </section>
        )}

        <section className="card">
          <div className="row">
            <span className="muted">{session.user.email}</span>
            <button className="btn light" style={{width:"auto",margin:0}} onClick={()=>supabase?.auth.signOut()}>Выйти из аккаунта</button>
          </div>
          {!isAdmin && <button className="btn light" disabled={busy} onClick={leaveRoom}>Выйти в меню / сменить комнату</button>}
          <button className="btn light" onClick={refresh}>Обновить</button>
        </section>

        {notice&&<p className="ok">{notice}</p>}
        {error&&<p className="error">{error}</p>}
        <p className="muted small">Валюта игровая. Бонус из мини-игры ограничен 100 ₽ на игрока.</p>
      </main>
    </>;
  }

  // ——— NORMAL GAME UI ———
  return <><header className="top"><h1>❄ Эльфа город</h1><p>{room?`Комната ${room.code} · ${statusLabel}`:"Войди в комнату, чтобы начать"}</p></header><main className="wrap">
    {!room&&<><section className="card"><h2>Создать комнату</h2><input className="field" value={roomName} onChange={e=>setRoomName(e.target.value)} placeholder="Название игры"/><button className="btn dark" onClick={createRoom} disabled={busy}>Создать комнату (только администратор)</button></section><section className="card"><h2>Войти по коду</h2><input className="field" value={myName} onChange={e=>setMyName(e.target.value)} placeholder="Твоё имя в игре"/><input className="field" value={roomCode} onChange={e=>setRoomCode(e.target.value)} placeholder="Например ELFA-4821"/><button className="btn" onClick={joinRoom} disabled={busy}>Подключиться</button></section></>}
    {room&&<><section className="balance"><small>КОШЕЛЁК · {player?.display_name||session.user.email}</small><div className="amount">{(player?.balance??0).toLocaleString("ru-RU")} ₽</div><small>Игровые рубли · Код комнаты: {room.code}</small></section><div className="nav">{[["home","🏦 Банк"],["props","🏠 Владения"],["catalog","🗺 Каталог"],["history","📜 История"],...(isAdmin?[["admin","⚙ Админ"]]:[])].map(([id,label])=><button key={id} className={tab===id?"active":""} onClick={()=>setTab(id)}>{label}</button>)}</div>
    {tab==="home"&&<><div className="grid"><div className="tile"><span className="muted">Игроков</span><b>{activePlayers.length}</b></div><div className="tile"><span className="muted">Мои владения</span><b>{properties.filter(p=>p.owner_player_id===player?.id).length}</b></div></div><section className="card"><h2>Последние операции</h2>{transactions.filter(t=>t.player_id===player?.id).slice(0,5).map(t=><div className="property" key={t.id}><b>{t.description}</b><div className="muted">{new Date(t.created_at).toLocaleString("ru-RU")}</div><b>{t.amount.toLocaleString("ru-RU")} ₽</b></div>)}{!transactions.filter(t=>t.player_id===player?.id).length&&<p className="muted">Операций пока нет.</p>}</section></>}
    {tab==="props"&&<section className="card"><h2>Мои владения</h2>{board.filter(c=>properties.some(p=>p.cell_id===c.id&&p.owner_player_id===player?.id)).map(c=>{const p=properties.find(p=>p.cell_id===c.id)!;return <div className="property" key={c.id}><b>{c.emoji} №{c.id} {c.name}</b><p className="muted">Покупка: {p.price} ₽ · аренда: {p.rent} ₽</p><p>{c.description}</p></div>})}{!properties.some(p=>p.owner_player_id===player?.id)&&<p className="muted">У тебя пока нет владений.</p>}</section>}
    {tab==="catalog"&&<section className="card"><h2>Каталог города</h2>{board.map(c=>{const p=properties.find(p=>p.cell_id===c.id);const owner=players.find(pl=>pl.id===p?.owner_player_id);return <div className="property" key={c.id}><div className="row"><b>{c.emoji} №{c.id} {c.name}</b><span className="tag">{owner?owner.display_name:"Свободно"}</span></div><p className="muted">{c.price===null?"Особая клетка":"Цена "+(p?.price??c.price)+" ₽"} · аренда {(p?.rent??c.rent)} ₽</p><p>{c.description}</p></div>})}</section>}
    {tab==="history"&&<section className="card"><h2>Журнал операций</h2>{transactions.map(t=><div className="property" key={t.id}><b>{t.description}</b><div className="muted">{new Date(t.created_at).toLocaleString("ru-RU")}</div><div>{t.amount.toLocaleString("ru-RU")} ₽</div></div>)}{!transactions.length&&<p className="muted">Журнал пуст.</p>}</section>}
    {tab==="admin"&&isAdmin&&<>
      {room.status==="active"?<section className="card"><h2>Управление партией</h2><p className="muted">Заверши текущую партию, когда все закончили. После этого можно будет начать новую с комнатой ожидания.</p><button className="btn dark" disabled={busy} onClick={endGame}>Завершить игру</button></section>
      :room.status==="ended"?<section className="card"><h2>Партия завершена</h2><p className="muted">Игроки остаются в комнате. Начни новую партию — все снова попадут в комнату ожидания.</p><button className="btn" disabled={busy} onClick={startNewGame}>Начать новую игру</button></section>:null}
      <section className="card"><h2>Комната</h2>
        <p className="muted">Чтобы создать другую комнату — выйди из этой. Игроки останутся здесь, но без тебя как администратора.</p>
        <button className="btn dark" disabled={busy} onClick={leaveRoom}>Выйти из комнаты</button>
      </section>
      {room.status==="active"&&<>
        <section className="card"><h2>Денежная операция</h2>
          <label>Игрок<select className="field" value={opPlayer} onChange={e=>setOpPlayer(e.target.value)}><option value="">Выбери игрока</option>{activePlayers.map(p=><option key={p.id} value={p.id}>{p.display_name} · {p.balance} ₽</option>)}</select></label>
          <label>Сумма<input className="field" type="number" min="1" value={opAmount} onChange={e=>setOpAmount(e.target.value)}/></label>
          <label>Причина<input className="field" value={opReason} onChange={e=>setOpReason(e.target.value)} placeholder="Бонус, аренда, штраф…"/></label>
          <div className="split"><button className="btn" disabled={!opPlayer||busy} onClick={()=>operation("credit")}>Начислить</button><button className="btn dark" disabled={!opPlayer||busy} onClick={()=>operation("debit")}>Списать</button></div>
        </section>
        <section className="card"><h2>Управление владениями</h2>
          <label>Объект<select className="field" value={cellId} onChange={e=>setCellId(e.target.value)}>{board.filter(c=>c.kind==="property").map(c=><option key={c.id} value={c.id}>№{c.id} — {c.name}</option>)}</select></label>
          <label>Владелец<select className="field" value={ownerId} onChange={e=>setOwnerId(e.target.value)}><option value="">Банк / свободно</option>{activePlayers.map(p=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>
          <button className="btn" disabled={busy} onClick={setOwner}>Назначить владельца</button>
          <label>Цена<input className="field" type="number" min="0" value={priceValue} onChange={e=>setPriceValue(e.target.value)}/></label>
          <label>Аренда<input className="field" type="number" min="0" value={rentValue} onChange={e=>setRentValue(e.target.value)}/></label>
          <button className="btn light" disabled={busy} onClick={savePropertyPrices}>Сохранить цену и аренду</button>
        </section>
        <section className="card"><h2>Массовые события</h2>
          <label>Сумма<input className="field" type="number" min="1" value={massAmount} onChange={e=>setMassAmount(e.target.value)}/></label>
          <div className="split">
            <button className="btn" disabled={busy} onClick={()=>massEvent("gift")}>🎁 Подарок всем</button>
            <button className="btn dark" disabled={busy} onClick={()=>massEvent("tax")}>🧾 Налог</button>
          </div>
          <button className="btn light" disabled={busy} onClick={()=>massEvent("double")}>✨ Удвоить всем</button>
        </section>
        <section className="card"><h2>Стартовый капитал</h2>
          <label>Сумма для новых партий<input className="field" type="number" min="0" value={startingBalanceValue} onChange={e=>setStartingBalanceValue(e.target.value)}/></label>
          <button className="btn light" disabled={busy} onClick={saveStartingBalance}>Сохранить</button>
        </section>
      </>}
    </>}
    <section className="card"><div className="row"><span className="muted">{session.user.email}</span><button className="btn light" style={{width:"auto",margin:0}} onClick={()=>supabase?.auth.signOut()}>Выйти из аккаунта</button></div>{!isAdmin&&<button className="btn light" disabled={busy} onClick={leaveRoom}>Выйти в меню / сменить комнату</button>}<button className="btn light" onClick={refresh}>Обновить данные</button></section></>}
    {notice&&<p className="ok">{notice}</p>}{error&&<p className="error">{error}</p>}
    <p className="muted small">Приложение использует общую базу данных. Не вводи реальные банковские данные — валюта здесь игровая.</p>
  </main></>;
}
