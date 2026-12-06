import localforage from 'localforage';

localforage.config({
  name: 'MitraAI',
  storeName: 'chat_data',
  description: 'Persistence layer for chat histories and sessions',
});

export const storage = localforage;
