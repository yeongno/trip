package com.yeongno.urimoim;

import android.app.*;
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
    static void show(Context c,String key,String message,boolean test) {
        SharedPreferences p=store(c);
        if (!allowed(c) || (!test && (p.getString("device","").isEmpty() || quiet(p)))) return;
        createChannel(c);
        Intent open=new Intent(c,MainActivity.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent view=PendingIntent.getActivity(c,10,open,PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String body = test || p.getBoolean("preview",false) ? message : "새 알림이 있어요";
        Notification n=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.ic_notification).setColor(0xff6840df)
            .setContentTitle("우리 모임").setContentText(body).setContentIntent(view)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER).setTimeoutAfter(86400000L).build();
        try { manager(c).notify(key,10,n); } catch(SecurityException ignored) { /* permission changed */ }
    }
    static synchronized void update(Context c, String id, JSONArray jobs, boolean quiet, int from, int to, boolean preview, long pause) {
        SharedPreferences p=store(c);
        if(id.isEmpty() || !id.equals(p.getString("device","")) || (!preview && p.getBoolean("preview",false))) manager(c).cancelAll();
        p.edit().putString("device",id).putString("jobs",jobs.toString()).putBoolean("quiet",quiet)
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
        String first="미리 알림을 확인해 주세요", tag="reminders";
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
                else if (now-when<1800000 && count++==0) { first=j.optString("label",first);tag=j.optString("key",tag); }
            }
        } catch (org.json.JSONException ignored) { return; }
        p.edit().putString("jobs",pending.toString()).apply();
        if (count>0) show(c,tag,count==1?first:"다가오는 일정과 할 일 "+count+"개를 확인해 주세요",false);
        if (next!=Long.MAX_VALUE) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);
    }
    @Override public void onReceive(Context context, Intent intent) { arm(context); }
}
