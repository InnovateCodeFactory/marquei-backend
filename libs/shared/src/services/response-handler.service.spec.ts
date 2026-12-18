import { BadRequestException } from '@nestjs/common';
import { ResponseHandlerService } from './response-handler.service';

function fakeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe('ResponseHandlerService', () => {
  const handler = new ResponseHandlerService();

  it('inclui o code estável quando a exceção traz um', async () => {
    const res = fakeRes();
    await handler.handle({
      res,
      method: async () => {
        throw new BadRequestException({
          statusCode: 400,
          code: 'ADDRESS_NOT_FOUND',
          message: 'Não localizamos o endereço.',
        });
      },
    });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      success: false,
      message: 'Não localizamos o endereço.',
      code: 'ADDRESS_NOT_FOUND',
    });
  });

  it('mantém o formato antigo (sem code) para exceções comuns', async () => {
    const res = fakeRes();
    await handler.handle({
      res,
      method: async () => {
        throw new BadRequestException('Email já está em uso');
      },
    });

    const body = res.json.mock.calls[0][0];
    expect(body.message).toBe('Email já está em uso');
    expect('code' in body).toBe(false);
  });
});
