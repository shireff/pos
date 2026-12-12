/* The phone's preview has no backend. This records what the phone would have
   sent, so a capture can show the quantity that reached the payload instead of
   asking anyone to take my word for it. */
export interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
}

export const recorded: RecordedCall[] = [];
(globalThis as unknown as { __recorded?: RecordedCall[] }).__recorded = recorded;

const record = (method: string) => async (url: string, body?: unknown) => {
  recorded.push({ method, url, body });
  return {
    data: {
      data: {
        id: 'preview-id',
        transfer: { id: 'preview-transfer-1' },
        movementEvent: { id: 'preview-movement-1' },
      },
    },
  };
};

export const client = {
  get: record('GET'),
  post: record('POST'),
  put: record('PUT'),
  patch: record('PATCH'),
  delete: record('DELETE'),
};
