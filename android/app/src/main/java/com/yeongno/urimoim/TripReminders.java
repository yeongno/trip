package com.yeongno.urimoim;

import android.app.*;
import android.graphics.*;
import android.content.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Calendar;
import java.text.SimpleDateFormat;
import java.util.Locale;

/** 다음 시각 하나만 예약한다. 기기 재시작·시각 변경 시 저장한 현지 시각에서 다시 계산한다. */
public final class TripReminders extends BroadcastReceiver {
    static final String OPEN = "com.yeongno.urimoim.NOTIFICATIONS";
    static final String CHANNEL = "trip_news";
    private static final int ID = 10;
    /** 앱 화면이 앞에 있는 동안 true. TripAlertsPlugin 이 바꾼다. */
    static volatile boolean front;
    static SharedPreferences store(Context c) {
        return c.getSharedPreferences("trip_alerts", Context.MODE_PRIVATE);
    }
    static NotificationManager manager(Context c) {
        return c.getSystemService(NotificationManager.class);
    }
    static void createChannel(Context c) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "모임 소식과 미리 알림", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager(c).createNotificationChannel(channel);
    }
    static boolean allowed(Context c) {
        NotificationChannel channel = manager(c).getNotificationChannel(CHANNEL);
        return manager(c).areNotificationsEnabled() && (channel == null || channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    static boolean quiet(SharedPreferences p) {
        if (p.getLong("pause",0L)>System.currentTimeMillis()) return true;
        if (!p.getBoolean("quiet",false)) return false;
        Calendar now=Calendar.getInstance();
        int time=now.get(Calendar.HOUR_OF_DAY)*60 + now.get(Calendar.MINUTE);
        int from=p.getInt("from",1320), to=p.getInt("to",480);
        return from<to ? time>=from && time<to : time>=from || time<to;
    }
    // 알림을 열기 전에 보여 줄 수 있는 종류만 기기의 그림으로 해석한다.
    private static final java.util.Set<String> KINDS = new java.util.HashSet<>(java.util.Arrays.asList(
        "invite","friend","chat","request","notice","poll","rsvp","plan","book","prep","money",
        "dues","feed","share","gift","dates","events","bookings","tasks","deadline"));
    private static android.graphics.Bitmap illustration(Context c, String kind) {
        String file = KINDS.contains(kind) ? "alerts/"+kind+".png" : "icon-192.png";
        try (java.io.InputStream in=c.getAssets().open("public/icons/"+file)) {
            return android.graphics.BitmapFactory.decodeStream(in);
        } catch(java.io.IOException e) { return null; }
    }
    // FCM에는 기본 그림 이름 또는 로컬 축소판의 키만 들어온다.
    private static Bitmap portrait(Context c,String art) {
        if(art==null || art.isEmpty()) return null;
        try {
            if(art.matches("trip|meetup|event|daily|coast|camp|rail")) {
                try(java.io.InputStream in=c.getAssets().open("public/icons/profiles/"+art+".png")) {
                    return BitmapFactory.decodeStream(in);
                }
            }
            if(!art.matches("u[0-9a-f]{24}")) return null;
            String src=new JSONObject(store(c).getString("photos","{}")).optString(art,"");
            if(!src.startsWith("data:image/jpeg;base64,") || src.length()>64000) return null;
            byte[] bytes=android.util.Base64.decode(src.substring(src.indexOf(',')+1),android.util.Base64.DEFAULT);
            BitmapFactory.Options bounds=new BitmapFactory.Options();
            bounds.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
            if(bounds.outWidth!=144 || bounds.outHeight!=144) return null;
            return BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        } catch(java.io.IOException | org.json.JSONException | IllegalArgumentException e) {return null;}
    }
    private static Bitmap picture(Context c,String kind,String art) {
        Bitmap badge=illustration(c,kind);
        if(kind.isEmpty()) return badge;
        Bitmap photo=portrait(c,art);
        if(photo==null || badge==null) return badge;
        Bitmap out=Bitmap.createBitmap(144,144,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(out);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        BitmapShader shader=new BitmapShader(photo,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
        Matrix scale=new Matrix();
        scale.setScale(132f/photo.getWidth(),132f/photo.getHeight());
        shader.setLocalMatrix(scale);
        paint.setShader(shader);
        canvas.drawCircle(66,66,66,paint);
        paint.setShader(null);
        paint.setColor(Color.WHITE);
        canvas.drawCircle(108,108,34,paint);
        BitmapShader stamp=new BitmapShader(badge,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
        scale.setScale(60f/badge.getWidth(),60f/badge.getHeight());
        scale.postTranslate(78,78);
        stamp.setLocalMatrix(scale);
        paint.setShader(stamp);
        canvas.drawCircle(108,108,30,paint);
        return out;
    }
    private static String caption(String kind) {
        switch(kind) {
            case "invite": return "함께할 모임을 확인해 보세요.";
            case "friend": return "친구 요청과 수락 소식을 확인하세요.";
            case "chat": return "대화에서 새 메시지를 확인하세요.";
            case "request": return "기다리는 신청을 확인해 주세요.";
            case "poll": case "deadline": return "모임에서 투표를 확인하세요.";
            case "rsvp": return "참석 명단을 확인해 보세요.";
            case "book": case "bookings": return "예약 정보와 시간을 확인하세요.";
            case "prep": case "tasks": return "준비 목록에서 할 일을 확인하세요.";
            case "money": case "dues": return "모임에서 내역을 확인하세요.";
            case "feed": return "피드에서 새 소식을 확인하세요.";
            case "plan": case "events": case "dates": return "모임에서 일정을 확인하세요.";
            default: return "눌러서 알림함 열기";
        }
    }
    // 방을 찾는 열쇠. 대화이거나 종류를 숨겨서 대화일 수 있는 푸시(서버의 24자)에만 있다. sw.js 와 같은 기준.
    private static String room(String key,String kind) {
        return key!=null && key.matches("[a-f0-9]{24}") && (kind==null || kind.isEmpty() || kind.equals("chat")) ? key : "";
    }
    // 열쇠를 동작 이름에 붙인다. PendingIntent 는 extra 만 다르면 같은 것으로 친다(Intent.filterEquals).
    private static Intent open(Context c,String room) {
        return new Intent(c,MainActivity.class).setAction(room.isEmpty() ? OPEN : OPEN+"."+room)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }
    /** 누른 알림의 방 열쇠. 방이 없는 알림이면 "", 알림을 누른 것이 아니면 null. 한 번만 읽힌다. */
    static String takeTap(Intent i) {
        String action=i==null ? null : i.getAction();
        if(action==null || !(action.equals(OPEN) || action.startsWith(OPEN+"."))) return null;
        i.setAction(Intent.ACTION_MAIN);
        return action.equals(OPEN) ? "" : action.substring(OPEN.length()+1);
    }
    static void close(Context c,String key) { manager(c).cancel(key,ID); }
    static synchronized void show(Context c,String key,String message,String kind,String photo,boolean test) {
        SharedPreferences p=store(c);
        if (!allowed(c) || (!test && (p.getString("device","").isEmpty() || quiet(p)))) return;
        createChannel(c);
        String room=room(key,kind);
        PendingIntent view=PendingIntent.getActivity(c,ID,open(c,room),PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean preview=p.getBoolean("preview",false) && !test && message!=null;
        String visible=preview && KINDS.contains(kind) ? kind : "";
        String title=test ? "테스트 알림이 도착했어요" : preview ? message : "새 알림이 있어요";
        Notification.Builder builder=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.ic_notification).setColor(0xff6735ee)
            .setContentTitle(title).setContentText(caption(visible)).setContentIntent(view)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true)
            // 같은 방의 다음 메시지도 소리로 알린다. 나머지는 떠 있는 알림을 조용히 바꾼다.
            .setOnlyAlertOnce(room.isEmpty())
            .setCategory(visible.equals("chat") ? Notification.CATEGORY_MESSAGE : Notification.CATEGORY_REMINDER).setTimeoutAfter(86400000L);
        // 앱을 쓰는 중에 온 대화는 소리 없이 띄운다(NotificationCompat.setSilent 와 같은 방법).
        if(front && !room.isEmpty()) builder.setGroup("silent").setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
        Bitmap art=picture(c,visible,photo);
        if (art!=null) builder.setLargeIcon(art);
        Notification n=builder.build();
        try { manager(c).notify(key,ID,n); } catch(SecurityException ignored) { return; /* permission changed */ }
        if(front && !room.isEmpty()) TripAlertsPlugin.shown(room);
    }
    static synchronized void update(Context c, String id, JSONArray jobs, JSONObject photos, boolean quiet, int from, int to, boolean preview, long pause) {
        SharedPreferences p=store(c);
        if(id.isEmpty() || !id.equals(p.getString("device","")) || (!preview && p.getBoolean("preview",false))) manager(c).cancelAll();
        p.edit().putString("device",id).putString("jobs",jobs.toString())
            .putString("photos",preview && !id.isEmpty()?photos.toString():"{}").putBoolean("quiet",quiet)
            .putInt("from",from).putInt("to",to).putBoolean("preview",preview).putLong("pause",pause).apply();
        arm(c);
    }
    static synchronized void arm(Context c) {
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        PendingIntent alarm=PendingIntent.getBroadcast(c,11,new Intent(c,TripReminders.class),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        alarms.cancel(alarm);
        SharedPreferences p=store(c);
        if (p.getString("device","").isEmpty() || !allowed(c)) return;
        long now=System.currentTimeMillis(), next=Long.MAX_VALUE;
        JSONArray pending=new JSONArray();
        int count=0;
        String first="미리 알림을 확인해 주세요", tag="reminders", kind="", photo="";
        SimpleDateFormat local=new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.ROOT);
        local.setLenient(false);
        try {
            JSONArray jobs=new JSONArray(p.getString("jobs","[]"));
            for (int i=0;i<jobs.length();i++){
                JSONObject j=jobs.optJSONObject(i);
                if(j==null) continue;
                long when;
                try { when=local.parse(j.getString("local")).getTime(); } catch(Exception e){continue;}
                if (when>now) { pending.put(j); next=Math.min(when,next); }
                else if (now-when<1800000 && count++==0) { first=j.optString("label",first);tag=j.optString("key",tag);kind=j.optString("kind","");photo=j.optString("art",""); }
            }
        } catch (org.json.JSONException ignored) { return; }
        p.edit().putString("jobs",pending.toString()).apply();
        if (count>0) show(c,tag,count==1?first:"다가오는 일정과 할 일 "+count+"개를 확인해 주세요",count==1?kind:"",count==1?photo:"",false);
        if (next!=Long.MAX_VALUE) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);
    }
    @Override public void onReceive(Context context, Intent intent) { arm(context); }
}
