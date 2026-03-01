#!/usr/bin/env node
/**
 * Simula e imprime cada passo do fluxo de submissão de arquivo no chat,
 * desde o drop/anexo até depois do refresh da página.
 *
 * Uso: node scripts/trace-file-submit.js
 *
 * No app real, os mesmos passos aparecem no console do browser com prefixo [FileTrace].
 * Filtre por "FileTrace" no DevTools para ver só esses logs.
 */

const ts = () => new Date().toISOString().slice(11, 23);

function step(label, detail = '') {
  console.log(`[FileTrace] ${ts()} ${label}${detail ? ' ' + (typeof detail === 'object' ? JSON.stringify(detail) : detail) : ''}`);
}

console.log('\n========== SIMULAÇÃO: SUBMISSÃO DE ARQUIVO NO CHAT ==========\n');
console.log('Cenário: Você já tem uma conversa (Lisa respondeu). Você carrega um arquivo (drag ou botão 📎).\n');
console.log('Causa do "perder o arquivo" entre passo 1 e 2:');
console.log('  A hidratação chama loadMessages(id) (Firebase) ao montar. Se essa promise resolver');
console.log('  DEPOIS de você soltar o arquivo, setMessages(loaded) sobrescreve as mensagens e apaga');
console.log('  o "File loaded". Correção: ao aplicar loaded, fazer merge com mensagens proativas (File loaded).\n');

// --- Fase 1: Entrada (drop ou attach)
step('1. handleDrop: arquivo(s) solto(s) na área do chat', { count: 1, names: ['videos.json'], activeSessionId: 's1' });
// OU
// step('1. handleFileSelect: anexo escolhido pelo botão 📎', { count: 1, names: ['videos.json'], activeSessionId: 's1' });

step('2. handleDropProcess: classificação dos arquivos', { json: 1, csv: 0, image: 0 });

// --- Fase 2: Processamento (exemplo JSON YouTube)
step('3a. JSON: lendo e parseando arquivo', { name: 'videos.json', size: 1024 });
step('3b. JSON detectado como dataset YouTube', { videosCount: 42 });
step('4. persistFileContextNow: gravando contexto YouTube no sessionStorage', { key: 'chatapp_chat_file_context_<username>' });
step('5. Enviando para backend: uploadDataset + saveJsonChatInput', {});
step('5. Backend respondeu OK', {});

step('6. appendProactiveFileMessage: adicionando mensagem "File loaded" ao chat', { qualifyParts: ['your YouTube dataset **videos.json** (42 videos).'], messagesLength: 'prev+1' });
step('6b. appendProactiveFileMessage: agendando setMessages (setTimeout 0)', { newMsgId: 'a-proactive-...' });
step('6c. appendProactiveFileMessage: setMessages executado; draft salvo no sessionStorage', { messagesLength: 3 });
step('7. Sessão atual marcada como isLoaded=true', { activeSessionId: 's1' });
step('8. handleDropProcess concluído', {});

console.log('\n========== REFRESH DA PÁGINA (F5) ==========\n');

// --- Fase 3: Após refresh (hidratação)
step('UNMOUNT: Chat desmontado (antes do refresh/remount)', { threadId: 's1', time: Date.now() });
step('MOUNT: Chat montado', { threadId: null, time: Date.now() });

step('REFRESH/HYDRATE: início (useEffect dependente de username)', { username: 'testuser' });
step('REFRESH/HYDRATE: 1. Buscando sessões no Firebase (getSessions)', {});
step('REFRESH/HYDRATE: 2. Sessões recebidas', { count: 3 });
step('REFRESH/HYDRATE: 3. setSessions (merge com loaded badges)', { count: 3 });
step('REFRESH/HYDRATE: 4. Sessão ativa restaurada do sessionStorage', { savedId: 's1', valid: true });
step('REFRESH/HYDRATE: 5b. loadMessages(id) — buscando mensagens da sessão no Firebase', { id: 's1' });
step('REFRESH/HYDRATE: 5b. setMessages: mensagens restauradas do Firebase', { messagesCount: 3 });
step('REFRESH/HYDRATE: 6. File context restaurado (YouTube) do sessionStorage', { name: 'videos.json', videos: 42 });
step('REFRESH/HYDRATE: fim', {});

console.log('\n========== FIM DA SIMULAÇÃO ==========\n');
console.log('No navegador: abra o DevTools (F12) → Console → filtre por "FileTrace" e carregue um arquivo (ou dê refresh) para ver os mesmos passos em tempo real.\n');
