# The Ledger — guida

Un'app per tenere il bilancio personale come quello di un'azienda: **conto economico, stato patrimoniale, rendiconto finanziario e indici**, con chiusura annuale al 31/12. Funziona su iPhone e su Mac, anche offline.

Il codice e i dati sono tuoi. L'app non dipende da nessun fornitore in particolare:

| Parte | Dove sta | Come la cambi |
|---|---|---|
| App | Questi file, su un hosting statico qualsiasi (GitHub Pages, Netlify, Cloudflare Pages…) | Copi la cartella altrove |
| Dati | Sul dispositivo, cifrati; copia sul tuo database Supabase; backup su iCloud Drive | Esporti il backup o il CSV e li importi altrove |
| AI (facoltativa) | Il fornitore che scegli, con la tua chiave | Cambi fornitore nelle impostazioni |

---

## 1. Pubblicare l'app (una volta, circa 10 minuti, dal Mac)

L'app è un insieme di file statici: serve solo un indirizzo **https**.

**Opzione A: GitHub Pages (gratis, consigliata)**
1. Crea un account su github.com, poi un repository nuovo (anche privato, se hai un piano che lo consente; altrimenti pubblico: nel codice non ci sono dati).
2. «Add file» → «Upload files» → trascina **il contenuto** della cartella `bilancio` (index.html, style.css, js/, icons/…).
3. Settings → Pages → Source: «Deploy from a branch», branch `main`, cartella `/ (root)` → Save.
4. Dopo un minuto l'app è su `https://tuonome.github.io/nome-repository/`.

**Opzione B: Netlify Drop**: vai su app.netlify.com/drop, trascina la cartella e crea un account gratuito per tenerla online.

Nel codice non ci sono dati né chiavi: anche se il repository è pubblico, nessuno vede nulla del tuo bilancio.

## 2. Installarla

- **iPhone:** apri l'indirizzo con Safari → tasto Condividi → «Aggiungi alla schermata Home».
- **Mac:** apri l'indirizzo con Safari → menu Archivio → «Aggiungi al Dock» (macOS Sonoma o successivo).

Al primo avvio crei l'**archivio** con una password. Salvala nel Portachiavi iCloud o nel tuo gestore password: **senza password i dati non si recuperano**, da nessuna parte.

Per cambiarla: **Altro → Sicurezza → Cambia password**. Tutto l'archivio viene ricifrato e caricato sul database in un'unica operazione; gli altri dispositivi chiedono la nuova password alla prima sincronizzazione. I backup salvati prima del cambio si ripristinano con la password di allora. The Portfolio usa la stessa password: dopo il cambio aprilo e allinealo (Altro → Password dell'archivio).

## 3. Database per iPhone + Mac (Supabase, gratis)

1. Crea un account su supabase.com → «New project». Regione: **Central EU (Frankfurt)**. Annota la password del database (non serve all'app).
2. Nel progetto apri **SQL Editor** → New query → incolla il contenuto di `supabase.sql` → Run.
3. **Authentication → Users → Add user → Create new user**: inserisci la tua email e una password, spunta «Auto Confirm User».
4. Per sicurezza, in **Authentication → Sign In / Providers** disattiva «Allow new users to sign up»: così nessun altro può creare utenti nel tuo progetto.
5. In **Project Settings → API** (o «API Keys») copia l'**URL del progetto** e la **chiave pubblica** (anon o publishable, *mai* la service_role/secret).
6. Sul **primo dispositivo** (quello dove hai creato l'archivio): Altro → Database e sincronizzazione → URL, chiave, email e password dell'utente → «Accedi e sincronizza».
7. Sul **secondo dispositivo**: alla prima apertura scegli «Ho già un archivio su un altro dispositivo» e inserisci gli stessi dati più la password dell'archivio.

Da quel momento la sincronizzazione è automatica. Su Supabase arrivano solo dati cifrati sul telefono (AES-256): chi gestisce il server vede solo testo illeggibile.

**Da sapere sul piano gratuito:** se per una settimana nessun dispositivo sincronizza, Supabase mette in pausa il progetto. L'app continua a funzionare con i dati locali; al rientro riattivi il progetto dalla dashboard di Supabase con un clic. Il piano gratuito non fa backup: per quello c'è il punto 5.

## 4. Lettura con AI (facoltativa)

Senza AI l'app capisce comunque frasi come «ieri benzina 60 € con carta» e legge gli scontrini con un OCR gratuito che lavora sul telefono.

Con l'AI la lettura degli scontrini è molto più precisa. In Altro → Lettura con AI scegli il fornitore e incolla una chiave API:
- OpenAI: platform.openai.com → API keys
- Anthropic (Claude): console.anthropic.com → API Keys
- Google Gemini: aistudio.google.com → Get API key
- Qualunque servizio compatibile OpenAI (Mistral, OpenRouter, un modello locale con Ollama): indica indirizzo e modello.

Si paga a consumo al fornitore, quindi conviene impostare un limite di spesa nel suo pannello. I nomi dei modelli cambiano nel tempo: se il modello proposto non funziona, scrivi nel campo «Modello» quello attuale indicato dal fornitore. All'AI arriva solo la frase o la foto dello scontrino, mai il bilancio. La chiave resta sul dispositivo e non viene sincronizzata, quindi va inserita su ciascun dispositivo.

## 5. Backup

Altro → «Salva backup cifrato» → su iPhone scegli «Salva su File» → iCloud Drive. L'app te lo ricorda ogni settimana. Il file è cifrato con la password dell'archivio e si ripristina su qualsiasi dispositivo, anche senza Supabase.

Per uscire del tutto dall'app ci sono «Tutte le scritture (CSV)» e «Dati leggibili (JSON)», non cifrati, in formato standard di partita doppia.

---

## Importare i movimenti di carte e conti

Registra → «Importa movimenti» (oppure da Altro). Prima scegli la **fonte** (Carta American Express, Carta Flexia UniCredit, Conto corrente UniCredit, o una che aggiungi con «+ Aggiungi fonte»), poi carichi il file scaricato dalla banca. Ogni fonte sa che tipo di file aspettarsi e su quale conto registrare: se carichi il file di un'altra fonte, l'app te lo segnala. Con «Modifica questa fonte» cambi nome, tipo di file o conto collegato.

### American Express

Carichi l'estratto American Express in **Excel** (consigliato) o in PDF, come lo scarichi da Amex. I due formati sono riconosciuti come lo stesso estratto: se li importi entrambi, i movimenti non vengono duplicati.
- L'app legge il PDF sul dispositivo e controlla che addebiti e accrediti coincidano con il riepilogo dell'estratto.
- Classifica le spese in base a esercenti noti e alla categoria stampata da Amex; quelle incerte le chiede a te e se le ricorda per i mesi successivi (tranne Amazon e simili, per cui puoi scegliere una categoria predefinita).
- Salta i movimenti già importati, quelli precedenti alla data di apertura dei conti e segnala i possibili doppioni di spese registrate a mano.
- Il pagamento dell'estratto precedente diventa un trasferimento dal conto corrente alla carta.

**UniCredit** (dal sito, export «XLS» dei movimenti):
- *Conto corrente*: stipendio, assegno unico, commissioni, ricariche, F24, bonifici, versamenti e prelievi vengono riconosciuti dalla causale; per gli altri bonifici e addebiti l'app usa il nome della controparte e impara le tue scelte. I pagamenti delle carte (Amex, Flexia) diventano trasferimenti verso la carta e non si duplicano con quelli già letti dagli estratti delle carte.
- *Carta Flexia*: solo data, esercente e importo (niente categorie né totali), quindi all'inizio l'app chiede di più e poi impara.
- Questi file non contengono i totali dell'estratto: dopo l'importazione conviene confrontare il saldo con quello della banca.

## Titoli da The Portfolio

Se usi The Portfolio, il bilancio prende da lì i dati dei titoli, senza inserimenti a mano (Altro → The Portfolio):

- **Conto economico** (gestione degli investimenti): dividendi lordi, plusvalenze e minusvalenze realizzate (LIFO, commissioni comprese), costi del broker; le ritenute estere tra le imposte. Ognuno alla sua data, dai saldi di apertura in poi.
- **Patrimonio netto**: la differenza tra valore di mercato (titoli + liquidità sul conto del broker) e valore contabile va nella *Riserva di valutazione titoli*, così l'EAT non oscilla con la borsa.
- **Valutazione a fine giornata**: si usano i prezzi di chiusura dell'ultimo giorno di borsa concluso, pubblicati da The Portfolio quando lo apri.
- **Versamenti**: il conto dei titoli mostra sempre l'intero valore del conto DEGIRO. Se un versamento non è ancora stato importato dalla banca, la liquidità si riduce in una riga a parte («Versamenti a DEGIRO non ancora importati dalla banca»), che si azzera quando importi l'estratto conto. Non registrarlo a mano.
- **Imposte italiane**: il 26% su plusvalenze (tolte le minusvalenze compensabili) e dividendi, calcolato da The Portfolio, entra tra le imposte quando matura e resta in «Debiti tributari su titoli» fino all'F24 dell'anno dopo. Quando importi quell'F24 l'app propone di chiudere il debito: controlla che riguardi davvero i titoli. A fine anno la differenza tra stima e pagato passa in conto economico. È una stima: l'importo definitivo lo fissa la dichiarazione.
- **Tasse sulla vendita ipotetica**: quelle che pagheresti vendendo tutto non sono un debito; riducono solo la PFN, in una riga a parte.
- **Quadratura** (Altro → The Portfolio): titoli alla chiusura + liquidità su DEGIRO = conto dei titoli. La riserva di valutazione è già compresa in quel valore e non va sommata.

The Ledger legge e basta: i dati arrivano dall'archivio di The Portfolio sullo stesso dispositivo o dal database (tabella `portfolio_records`). Non registrare a mano dividendi o valutazioni del conto titoli, per non contarli due volte.

## Liquidità disponibile per investimenti finanziari

In Altro → Preferenze imposti la **scorta di sicurezza di liquidità** (per esempio 30.000 €), e la cambi tu quando vuoi. In alto in Bilancio, in Indici (Cassa e debito) e in The Portfolio vedi quanto puoi investire oltre la scorta:

conto corrente e contanti − carte di credito da addebitare + liquidità sul conto del broker − versamenti al broker non ancora importati dalla banca − scorta di sicurezza.

Non è un fondo del bilancio (non è un debito): è un indicatore, e non cambia lo stato patrimoniale.

## Conto economico: due viste

Nel conto economico riclassificato scegli tra **% sui ricavi** (ogni voce come quota dei ricavi: la riga EBITDA è l'EBITDA margin) e **Cascata** (ogni barra parte da dove finisce quella sopra). La scelta resta memorizzata sul dispositivo. Con il confronto con l'anno prima, la cascata mostra gli importi in euro interi.

## Come funziona la contabilità

**Partita doppia.** Ogni movimento è una scrittura con dare e avere, sempre in pareggio. Per questo i tre prospetti tornano sempre tra loro.

**Tipi di registrazione**
- *Spesa*: costo (o bene) in dare, mezzo di pagamento in avere. Pagare con la carta di credito crea un debito verso la carta.
- *Entrata*: conto di incasso in dare, entrata in avere.
- *Trasferimento*: saldo della carta, prelievo di contanti, acquisto o vendita di titoli. Non è né un costo né un'entrata.
- *Rata*: la quota capitale riduce il debito, gli interessi sono un costo.
- *Avanzata*: una scrittura libera su più righe.

**Spese grandi.** Sopra la soglia (500 € di default) l'app chiede se registrarle:
- come **bene durevole**: va nello stato patrimoniale e si ammortizza negli anni;
- **spalmate su 12 mesi** (assicurazioni, bollo): entrano nei risconti e diventano costo mese per mese;
- come spesa normale.

**Sempre aggiornato, come se oggi fosse il 31/12.** Ammortamenti e quote dei costi spalmati sono calcolati fino alla data che scegli. Il patrimonio netto è il patrimonio iniziale più i risultati degli anni chiusi più il risultato dell'anno in corso.

**Chiusura dell'esercizio** (Altro → Esercizi, dal 31/12):
1. quadratura di conti e carte con gli estratti conto (le differenze vanno a sopravvenienze);
2. valutazione di titoli e immobili al valore di mercato (le differenze diventano rivalutazioni o svalutazioni);
3. blocco dell'anno in sola lettura.

Le correzioni successive si registrano nell'anno in corso come sopravvenienze. In alternativa riapri l'esercizio: la riapertura resta annotata nello storico.

**Due versioni di ogni prospetto: riclassificata e civilistica.** In Altro → Preferenze scegli quale vedere per prima; dai prospetti passi dall'una all'altra con un tocco. Ogni voce si apre per mostrare le categorie, ogni categoria porta ai suoi movimenti.

*Conto economico riclassificato a margini*
- Ricavi totali − Costi totali (solo costi monetari: beni, servizi, affitti passivi, personale, oneri diversi) = **EBITDA**.
- − Ammortamenti e svalutazioni dei beni = **EBIT**.
- ± Gestione degli investimenti (affitti, dividendi, interessi attivi, plusvalenze, al netto di costi e ammortamenti degli immobili a reddito), − oneri finanziari, ± rettifiche di valore, ± componenti non ricorrenti = **EBT**.
- − Imposte = **EAT**.
- \+ Poste non monetarie = **Autofinanziamento**.

Un immobile affittato va segnato come «Gestione degli investimenti» nel suo conto, così il suo ammortamento finisce nella gestione degli investimenti. Le spese e l'IMU dell'immobile affittato vanno nelle categorie «Immobili a reddito».

*Conto economico civilistico* (art. 2425 c.c.): A) Valore della produzione, B) Costi della produzione con le voci da 6) a 14), C) gestione finanziaria, D) rettifiche, 20) imposte, 21) risultato. Ogni categoria si può spostare su un'altra voce dal suo conto.

*Stato patrimoniale riclassificato* (criterio finanziario):
- attivo corrente e non corrente;
- patrimonio netto;
- passività a breve e a lungo termine. La quota dei mutui da rimborsare entro 12 mesi viene stimata sulle rate pagate nell'ultimo anno, oppure la indichi tu nel conto del mutuo.

Sotto trovi i margini: capitale circolante netto, margine di struttura e posizione finanziaria netta.

*Stato patrimoniale civilistico* (art. 2424 c.c.): immobilizzazioni, attivo circolante, ratei e risconti; patrimonio netto e debiti.

**Indici** (sezione a sé nella barra in basso). Ogni indice ha il tasto «Come si calcola», che mostra la formula, i tuoi numeri inseriti nella formula e come leggere il risultato.
- *Redditività:* EBITDA margin, ROS (EBIT margin), ROE, ROA, ROIC, EVA, rendimento degli investimenti.
- *Cassa e debito:* FCFF, PFN, PFN a breve, PFN/FCFF, PFN/EBITDA, DSCR, copertura degli interessi, leva.
- *Liquidità e struttura:* liquidità corrente, copertura della liquidità in mesi, copertura delle immobilizzazioni.
- *Personali:* incidenza dei costi fissi, indipendenza finanziaria (quanto del tenore di vita coprono le rendite).

L'EVA usa un costo del capitale proprio del 12%, modificabile in Altro → Preferenze.

**Convenzioni:** il risultato netto del riclassificato si chiama EAT. I valori negativi sono tra parentesi; il punto separa le migliaia. La PFN è liquidità più titoli vendibili, tolte le tasse stimate sulla vendita (azioni sì, fondo pensione no; si cambia nel singolo conto) meno debiti finanziari. La PFN a breve non conta i titoli, a meno che il conto sia segnato come attivo corrente. PFN positiva = cassa netta, negativa = debito netto.

**Aspetto.** Di default l'app è chiara dall'alba al tramonto e scura di notte, con orari calcolati per il centro Italia. In Altro → Aspetto puoi scegliere invece di seguire iPhone/Mac, o un tema sempre chiaro o sempre scuro.

**Testata bloccata.** In ogni pagina la riga del titolo resta in alto mentre si scorre e mostra il nome della pagina; in Bilancio e Indici anche la data, in Bilancio restano fissi anche i nomi dei prospetti. Con il telefono in orizzontale scorre con la pagina.

**Rendiconto finanziario** con il metodo diretto, sui movimenti di conti e contanti, diviso in gestione corrente, investimenti e finanziamenti.


**Detrazioni 730**: spunta «Detraibile» sulle spese; in Movimenti il filtro «Solo 730» le elenca con il totale.

## Struttura dei file

```
index.html            pagina dell'app
style.css             aspetto (chiaro/scuro automatico)
js/ledger.js          motore contabile: piano dei conti, prospetti, indici
js/parse.js           lettura di frasi e scontrini senza AI
js/store.js           archivio locale cifrato (IndexedDB + AES-GCM)
js/sync.js            sincronizzazione Supabase (API REST standard)
js/ai.js              fornitori AI intercambiabili e OCR locale
sw.js                 funzionamento offline
supabase.sql          tabella e regole di sicurezza del database
```

Nessuna libreria da installare e nessun passaggio di compilazione. L'unica risorsa esterna è il lettore OCR (Tesseract.js), che viene scaricato da jsdelivr solo la prima volta che lo usi.

Per aggiornare l'app sostituisci i file sull'hosting e cambia `VERSION` in `sw.js`, così i dispositivi scaricano la nuova versione.
