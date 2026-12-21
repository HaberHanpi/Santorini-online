FROM modelscope-registry.cn-beijing.cr.aliyuncs.com/modelscope-repo/python:3.10

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860

WORKDIR /home/user/app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY index.html menu.html profile.html modes.html online.html leaderboard.html game.html discussions.html discussion.html admin.html replay.html ./
COPY css ./css
COPY js ./js
COPY server.py ./

EXPOSE 7860

ENTRYPOINT ["python", "-u", "server.py"]
